const { randomUUID } = require("node:crypto");
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const estimate = (value) => value === null || (finite(value) && value >= 0);
// Signal/analysis failures and V8 deflation/release timeouts may await the firmware's
// explicit release handshake. Pressure, USB and unknown faults stay locked.
const qualityFailures = new Set([
  "no_valid_pulse_or_poor_cuff_signal",
  "not_enough_peaks",
  "too_few_envelope_points",
  "map_not_bracketed",
  "weak_envelope",
  "sys_crossing_missing",
  "dia_crossing_missing",
  "map_invalid",
  "pulse_invalid",
  "sys_not_above_map",
  "map_not_above_dia",
  "sys_map_gap",
  "map_dia_gap",
  "pulse_pressure_gap",
  "pulse_out_of_range",
  "nonfinite_result",
  "quality_check_failed",
  "sampling_overrun",
]);
const errorMessage = (reason) => {
  if (["release_not_confirmed", "release_unconfirmed"].includes(reason))
    return "BP prototype stopped: Cuff pressure release could not be confirmed. Do not retry. Check the release valve, tubing and pressure sensor locally.";
  if (
    ["inflation_stall", "inflation_timeout", "no_valid_pulse_or_poor_cuff_signal"].includes(reason)
  )
    return "BP prototype stopped: Measurement failed. No reliable cuff/pulse signal was detected. Check cuff placement and tubing, and try again only after the cuff is fully deflated and the equipment has been checked.";
  return `BP prototype stopped: ${reason}. Check the bench hardware and confirm the cuff is fully deflated before restarting.`;
};

class BpProtocol {
  constructor() {
    this.streamId = randomUUID();
    this.sequence = 0;
    this.runId = 0;
    this.connected = false;
    this.identified = false;
    this.active = false;
    this.started = false;
    this.locked = false;
    this.firmware = "legacy";
    this.awaitingRelease = false;
    this.pendingResult = null;
    this.lastError = null;
    this.recoveryReason = null;
  }
  supportsRelease() {
    return ["v8.2.2", "v8.2.3", "v8.2.4", "v8.2.5"].includes(this.firmware);
  }
  hasIndependentRelease() {
    return ["v8.2.3", "v8.2.4", "v8.2.5"].includes(this.firmware);
  }
  packet(event) {
    return {
      type: "bp_prototype",
      protocol_version: 1,
      stream_id: this.streamId,
      sequence: this.sequence,
      ready:
        this.connected &&
        this.identified &&
        !this.locked &&
        !this.active &&
        !this.awaitingRelease &&
        this.pendingResult === null,
      active: this.active,
      event,
    };
  }
  snapshot() {
    return this.packet({ kind: "snapshot", message: this.lastError });
  }
  emit(event) {
    this.sequence++;
    return this.packet({ ...event, run_id: this.runId });
  }
  begin() {
    if (this.active) throw new Error("A BP bench run is already active.");
    if (
      !this.connected ||
      !this.identified ||
      this.locked ||
      this.awaitingRelease ||
      this.pendingResult !== null
    )
      throw new Error("BP board not ready. Check measurement and cuff-release status.");
    this.active = true;
    this.started = false;
    this.runId++;
    this.pendingResult = null;
    this.lastError = null;
    this.recoveryReason = null;
    return this.emit({ kind: "pending" });
  }
  problem(message) {
    return this.emit({ kind: "error", message });
  }
  fail(message, awaitingRelease = false, reason = null) {
    this.pendingResult = null;
    this.active = false;
    this.started = false;
    this.locked = true;
    this.awaitingRelease = awaitingRelease;
    this.recoveryReason = awaitingRelease ? reason : null;
    this.lastError = message;
    return this.emit({
      kind: "error",
      message,
      awaiting_release: awaitingRelease,
      ...(reason ? { reason } : {}),
    });
  }
  deflationTimeout() {
    // A known acquisition timeout may recover only from this requested run.
    // Text and JSON describe the same fault; neither may clear a hard lock.
    const recoverable =
      this.supportsRelease() &&
      this.connected &&
      this.identified &&
      ((this.active && this.started && !this.locked) ||
        (this.awaitingRelease && this.recoveryReason === "deflation_timeout"));
    return this.fail(
      recoverable
        ? "Deflation took too long. No BP reading was saved. Waiting for confirmed cuff release before a manual retry."
        : errorMessage("deflation_timeout"),
      recoverable,
      "deflation_timeout",
    );
  }
  qualityFailure(reason, diagnostics) {
    const recoverable =
      this.supportsRelease() &&
      (this.started || this.awaitingRelease) &&
      qualityFailures.has(reason);
    const packet = this.fail(
      recoverable
        ? "No reliable BP reading was obtained. Waiting for confirmed cuff release before retrying."
        : errorMessage(reason),
      recoverable,
      reason,
    );
    packet.event.reason = reason;
    // Preserve firmware timing evidence even when verbose serial logging is off.
    packet.event.diagnostics = {};
    for (const key of [
      "missed_sample_slots",
      "max_adc_read_us",
      "skipped_live_frames",
      "peaks_detected",
      "envelope_points",
    ]) {
      if (finite(diagnostics?.[key]) && diagnostics[key] >= 0)
        packet.event.diagnostics[key] = diagnostics[key];
    }
    return packet;
  }
  releaseFailure() {
    // V8 continues checking release while idle after its 10-second timeout.
    // Only recover a current attempt; never clear an unrelated hardware lock.
    const recoverable =
      this.supportsRelease() &&
      this.connected &&
      this.identified &&
      (this.active || this.awaitingRelease);
    return this.fail(
      recoverable
        ? "Cuff release is taking longer than expected. Waiting for the firmware to confirm release and readiness."
        : errorMessage("release_unconfirmed"),
      recoverable,
      this.recoveryReason,
    );
  }
  process(raw) {
    const line = raw.trim();
    const v7Banner = ["VITAL-HUB BP V7 FINAL", "VITAL-HUB BP V7 FINAL READY"].includes(line);
    const v8Match = /^VITAL-HUB BP V(8\.2\.[2345]) QUALITY(?: READY)?$/.exec(line);
    const v8Banner = !!v8Match;
    if (
      (v7Banner ||
        v8Banner ||
        line === "DIY OSCILLOMETRIC BP PROTOTYPE" ||
        line === "TEMPORARY OSCILLOMETRIC BP PROTOTYPE") &&
      (this.active || this.awaitingRelease)
    )
      return [
        this.fail("BP prototype stopped: board restarted during the bench run. Result discarded."),
      ];
    if (v7Banner || v8Banner || line === "TEMPORARY OSCILLOMETRIC BP PROTOTYPE") {
      this.firmware = v8Banner ? `v${v8Match[1]}` : v7Banner ? "v7" : "legacy";
      this.identified = true;
      return [this.emit({ kind: "ready" })];
    }
    const structuredFirmware = this.firmware !== "legacy";
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      /* Non-JSON diagnostics. */
    }
    // V8 checks cuff release BEFORE printing its measurement-start marker.
    // Release faults can also arrive after an abort. Never silently lose them.
    if (structuredFirmware && data?.prototype === true) {
      // V8.2.3–V8.2.5 report release independently of the acquisition result.
      // A warning must neither discard that result nor authorize a new run.
      if (this.hasIndependentRelease() && data.event === "release_warning") {
        return this.active && this.started
          ? [this.emit({ kind: "stage", stage: "deflating" })]
          : [];
      }
      if (
        data.status === "error" &&
        (this.active ||
          this.awaitingRelease ||
          ["release_not_confirmed", "release_unconfirmed"].includes(data.reason))
      ) {
        if (["release_not_confirmed", "release_unconfirmed"].includes(data.reason))
          return [this.releaseFailure()];
        if (data.reason === "deflation_timeout") return [this.deflationTimeout()];
        return [this.qualityFailure(String(data.reason || "firmware error"), data)];
      }
      if (this.supportsRelease() && data.event === "cuff_release") {
        if (this.hasIndependentRelease() && this.pendingResult) {
          if (
            this.connected &&
            this.identified &&
            this.active &&
            !this.locked &&
            data.released === true &&
            data.ready_for_start === true &&
            finite(data.pressure_mmhg) &&
            Math.abs(data.pressure_mmhg) <= 2
          ) {
            const result = this.pendingResult;
            this.pendingResult = null;
            this.active = false;
            this.started = false;
            return [this.emit({ kind: "complete", result })];
          }
          return []; // Keep the valid capture while the valve finishes releasing.
        }
        if (data.released === false) return [this.releaseFailure()];
        if (
          this.awaitingRelease &&
          this.connected &&
          this.identified &&
          data.released === true &&
          data.ready_for_start === true &&
          finite(data.pressure_mmhg) &&
          Math.abs(data.pressure_mmhg) <= 2
        ) {
          this.awaitingRelease = false;
          this.locked = false;
          this.lastError = null;
          const reason = this.recoveryReason;
          this.recoveryReason = null;
          return [this.emit({ kind: "retry_ready", pressure_mmhg: data.pressure_mmhg, reason })];
        }
        // A confirmation alone never starts another physical cycle.
        return [];
      }
    }
    if (
      this.supportsRelease() &&
      (this.active || this.awaitingRelease) &&
      ["ERROR: Deflation timeout.", "Deflation timeout."].includes(line)
    ) {
      return [this.deflationTimeout()];
    }
    if (
      this.awaitingRelease &&
      /^(ERROR:|PRESSURE LIMIT|Safety limit reached\.|Inflation timeout\.|Deflation timeout\.)/.test(
        line,
      )
    ) {
      return [this.fail(`BP prototype stopped: ${line} Check the hardware before restarting.`)];
    }
    if (!this.active) return []; // No unsolicited, cached or late results.
    if (
      line === (structuredFirmware ? "VITAL-HUB BP MEASUREMENT" : "STARTING OSCILLOMETRIC BP DEMO")
    ) {
      if (this.started) return [];
      this.started = true;
      return [this.emit({ kind: "started" })];
    }
    // A requested run can acknowledge its start with live inflation JSON if
    // the text banner was lost. Never use a late result/release/deflation
    // frame to acknowledge a new run, and never start from unsolicited data.
    if (
      !this.started &&
      structuredFirmware &&
      data?.prototype === true &&
      data.status === "measuring" &&
      data.stage === "inflating" &&
      finite(data.pressure_mmhg) &&
      data.pressure_mmhg >= 0
    ) {
      this.started = true;
      return [
        this.emit({ kind: "started" }),
        this.emit({ kind: "pressure", pressure_mmhg: data.pressure_mmhg }),
      ];
    }
    if (
      /^(ERROR:|PRESSURE LIMIT|Safety limit reached\.|Inflation timeout\.|Deflation timeout\.)/.test(
        line,
      )
    ) {
      if (line.startsWith("Inflation timeout."))
        return [this.fail(errorMessage("inflation_timeout"))];
      return [
        this.fail(`BP prototype stopped: ${line} Check the bench hardware before restarting.`),
      ];
    }
    if (!this.started) return [];
    const stages = {
      "Stage 1: INFLATION": "inflating",
      "Stage 2: PRESSURE HOLD": "holding",
      "Stage 3: OSCILLOMETRIC DEFLATION": "deflating",
      "STAGE 1: INFLATION": "inflating",
      "Holding briefly...": "holding",
      "STAGE 2: CONTROLLED DEFLATION V7 FINAL": "deflating",
      "STAGE 2: CONTROLLED DEFLATION V8 QUALITY": "deflating",
    };
    if (stages[line]) return [this.emit({ kind: "stage", stage: stages[line] })];
    if (!data || (structuredFirmware ? data.prototype !== true : data.demo_only !== true))
      return [];
    if (data.status === "error")
      return [this.fail(errorMessage(String(data.reason || "firmware error")))];
    if (data.status === "measuring" && finite(data.pressure_mmhg) && data.pressure_mmhg >= 0) {
      return [this.emit({ kind: "pressure", pressure_mmhg: data.pressure_mmhg })];
    }
    if (data.status !== "complete") return [];
    const markedUnvalidated = structuredFirmware
      ? data.clinical_validated === false && typeof data.measurement_valid === "boolean"
      : data.valid === false;
    if (
      !markedUnvalidated ||
      ![data.systolic_mmhg, data.diastolic_mmhg, data.map_mmhg, data.pulse_bpm].every(estimate)
    ) {
      return [this.fail("Unexpected BP prototype result format. Result discarded.")];
    }
    if (
      structuredFirmware &&
      (data.measurement_valid !== true ||
        ![data.systolic_mmhg, data.diastolic_mmhg, data.map_mmhg, data.pulse_bpm].every(
          (value) => finite(value) && value > 0,
        ))
    ) {
      return [this.qualityFailure("no_valid_pulse_or_poor_cuff_signal", data)];
    }
    const result = {
      systolic: data.systolic_mmhg,
      diastolic: data.diastolic_mmhg,
      map: data.map_mmhg,
      pulse: data.pulse_bpm,
      // Algorithm quality is not clinical validation, even when it passes.
      valid: false,
      demoOnly: true,
      algorithmValid: structuredFirmware ? data.measurement_valid : null,
      reason: structuredFirmware
        ? "prototype_not_clinically_validated"
        : "pressure_sensor_range_limited",
    };
    if (this.hasIndependentRelease()) {
      // Result frames are emitted while firmware is still busy. Only a later
      // explicit cuff_release handshake completes this run for the browser.
      this.pendingResult = result;
      return [this.emit({ kind: "stage", stage: "deflating" })];
    }
    this.active = false;
    this.started = false;
    return [this.emit({ kind: "complete", result })];
  }
}
module.exports = { BpProtocol };
