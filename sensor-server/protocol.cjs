// Convert the supplied firmware's serial lines into fresh, typed events.
// Repeated Heart Rate/SpO2 text is NOT a new pulse result.
const { randomUUID } = require("node:crypto");
const finite = (value) => typeof value === "number" && Number.isFinite(value);

class SensorProtocol {
  constructor() {
    this.streamId = randomUUID();
    this.sequence = 0;
    this.pulseId = 0;
    this.activePulse = false;
    this.discardNextFrame = false;
    this.discardFrame = false;
    this.report = null;
    this.reportReady = false;
    this.data = {
      weight_kg: null,
      height_cm: null,
      temperature_c: null,
      heart_rate_bpm: null,
      spo2_percent: null,
      status: "waiting",
    };
  }

  packet(event) {
    return {
      type: "sensor_update",
      protocol_version: 2,
      stream_id: this.streamId,
      sequence: this.sequence,
      ...this.data,
      event,
      timestamp: new Date().toISOString(),
    };
  }

  snapshot() {
    return this.packet({ kind: "snapshot" });
  }

  emit(event) {
    this.sequence++;
    return this.packet(event);
  }

  connectionError() {
    this.activePulse = false;
    this.report = null;
    this.reportReady = false;
    this.data = {
      weight_kg: null,
      height_cm: null,
      temperature_c: null,
      heart_rate_bpm: null,
      spo2_percent: null,
      status: "disconnected",
    };
    return this.emit({
      kind: "error",
      message: "ESP32 serial connection unavailable. Check USB and close other serial programs.",
    });
  }

  beginPulse() {
    this.pulseId++;
    this.activePulse = true;
    this.discardNextFrame = true;
    this.data.heart_rate_bpm = null;
    this.data.spo2_percent = null;
    this.data.status = "pulse_measuring";
    return this.emit({ kind: "pulse_started", pulse_id: this.pulseId });
  }

  failPulse(message) {
    this.activePulse = false;
    this.data.heart_rate_bpm = null;
    this.data.spo2_percent = null;
    this.data.status = "pulse_failed";
    return this.emit({ kind: "pulse_failed", pulse_id: this.pulseId, message });
  }

  measurement(sensor, value) {
    const field = { temperature: "temperature_c", height: "height_cm", weight: "weight_kg" }[
      sensor
    ];
    this.data[field] = value;
    return this.emit({ kind: "measurement", sensor, value });
  }

  // The current MAX30102 firmware prints a bounded report. Pair BPM and SpO2
  // only inside that report; repeated completed reports are never new tests.
  finishReport(lines) {
    const messages = [];
    for (const line of lines) {
      const scalar = /^(Weight|Height|Temperature)\s*:\s*(-?\d+(?:\.\d+)?)\s*(kg|cm|C)$/i.exec(
        line,
      );
      if (
        scalar &&
        scalar[3].toLowerCase() ===
          { weight: "kg", height: "cm", temperature: "c" }[scalar[1].toLowerCase()]
      ) {
        messages.push(this.measurement(scalar[1].toLowerCase(), Number(scalar[2])));
      }
    }
    const status = lines
      .find((line) => /^Status\s*:/.test(line))
      ?.split(":")
      .slice(1)
      .join(":")
      .trim();
    const countdown = lines
      .map((line) => /^Measuring\s*:\s*(\d+) s remaining$/.exec(line))
      .find(Boolean);
    const continuousStage = {
      "Stabilizing signal": "stabilizing",
      "Collecting pulse waveform": "collecting",
      "Adjust finger - signal saturated": "adjust_finger",
      "Low signal quality - keep still": "low_quality",
      "Live measurement": "collecting",
    }[status];
    if (continuousStage) {
      // Stream qualified pairs within one physical finger cycle. A client joining an
      // existing cycle must observe removal before accepting a new result.
      this.data.status = "pulse_collecting";
      if (!this.activePulse && this.reportReady) {
        messages.push(this.beginPulse());
        this.discardNextFrame = false;
        this.reportReady = false;
        messages.push(this.emit({ kind: "finger_detected", pulse_id: this.pulseId }));
      }
      this.data.status = "pulse_collecting";
      if (!this.activePulse) {
        messages.push(this.emit({ kind: "pulse_remove_finger" }));
        return messages;
      }
      const bpmLine = lines
        .map((line) => /^Heart rate\s*:\s*(\d+(?:\.\d+)?) BPM$/i.exec(line))
        .find(Boolean);
      const oxygenLine = lines
        .map((line) => /^Oxygen \(SpO2\)\s*:\s*(\d+(?:\.\d+)?) %$/i.exec(line))
        .find(Boolean);
      const bpm = bpmLine ? Number(bpmLine[1]) : null;
      const spo2 = oxygenLine ? Number(oxygenLine[1]) : null;
      if (
        status === "Live measurement" &&
        finite(bpm) &&
        finite(spo2) &&
        bpm >= 45 &&
        bpm <= 180 &&
        spo2 >= 70 &&
        spo2 <= 100
      ) {
        this.data.status = "pulse_collecting";
        this.data.heart_rate_bpm = bpm;
        this.data.spo2_percent = spo2;
        messages.push(
          this.emit({
            kind: "pulse_sample",
            pulse_id: this.pulseId,
            heart_rate_bpm: bpm,
            spo2_percent: spo2,
          }),
        );
      } else {
        this.data.heart_rate_bpm = this.data.spo2_percent = null;
        messages.push(
          this.emit({
            kind: "pulse_progress",
            pulse_id: this.pulseId,
            stage: status === "Live measurement" ? "low_quality" : continuousStage,
          }),
        );
      }
    } else if (status === "Waiting for sensor") {
      this.activePulse = false;
      this.reportReady = false;
      this.data.heart_rate_bpm = this.data.spo2_percent = null;
      this.data.status = "pulse_sensor_waiting";
      messages.push(this.emit({ kind: "pulse_sensor_waiting" }));
    } else if (status === "Place finger to start" || status === "No finger detected") {
      this.activePulse = false;
      this.reportReady = true;
      this.data.heart_rate_bpm = this.data.spo2_percent = null;
      this.data.status = "ready";
      messages.push(this.emit({ kind: "pulse_ready" }));
    } else if (status === "Sensor not detected") {
      this.activePulse = false;
      this.reportReady = false;
      this.data.status = "pulse_unavailable";
      messages.push(
        this.emit({
          kind: "pulse_unavailable",
          message: "MAX30102 sensor not detected. Check its connection.",
        }),
      );
    } else if (status === "Adjust finger and hold still" || status?.endsWith("- retry")) {
      this.reportReady = false;
      messages.push(this.failPulse(`${status}. Remove your finger, then try again.`));
    } else if (countdown) {
      const seconds = Number(countdown[1]);
      if (seconds > 10) return messages;
      if (!this.activePulse && this.reportReady) {
        messages.push(this.beginPulse());
        this.discardNextFrame = false;
        this.reportReady = false;
        messages.push(this.emit({ kind: "finger_detected", pulse_id: this.pulseId }));
      }
      // A bridge starting mid-test waits for removal and a fresh finger cycle.
      this.data.status = "pulse_measuring";
      if (this.activePulse)
        messages.push(
          this.emit({
            kind: "pulse_countdown",
            pulse_id: this.pulseId,
            remaining_seconds: seconds,
          }),
        );
    } else if (status === "Measurement complete") {
      this.data.status = "success";
      if (!this.activePulse) return messages;
      const bpmLine = lines
        .map((line) => /^Heart rate\s*:\s*(\d+(?:\.\d+)?) BPM$/i.exec(line))
        .find(Boolean);
      const oxygenLine = lines
        .map((line) => /^Oxygen \(SpO2\)\s*:\s*(\d+(?:\.\d+)?) %$/i.exec(line))
        .find(Boolean);
      const bpm = bpmLine ? Number(bpmLine[1]) : null;
      const spo2 = oxygenLine ? Number(oxygenLine[1]) : null;
      if (!finite(bpm) || !finite(spo2) || bpm < 45 || bpm > 180 || spo2 < 70 || spo2 > 100) {
        messages.push(
          this.failPulse("Incomplete or invalid BPM/SpO2 result. Remove your finger and retry."),
        );
      } else {
        this.activePulse = false;
        this.data.heart_rate_bpm = bpm;
        this.data.spo2_percent = spo2;
        messages.push(
          this.emit({
            kind: "pulse_complete",
            pulse_id: this.pulseId,
            heart_rate_bpm: bpm,
            spo2_percent: spo2,
          }),
        );
      }
    }
    return messages;
  }

  process(rawLine) {
    const line = rawLine.trim();
    if (!line) return [];
    if (line === "---------- VITAL-HUB ----------") {
      this.report = [];
      return [];
    }
    if (this.report !== null) {
      if (line === "-------------------------------") {
        const report = this.report;
        this.report = null;
        return this.finishReport(report);
      }
      if (this.report.length < 32) this.report.push(line);
      else this.report = null;
      return [];
    }
    if (line.includes("HEART RATE + SPO2 TEST")) return [this.beginPulse()];
    if (line.includes("Finger detected")) {
      const messages = this.activePulse ? [] : [this.beginPulse()];
      messages.push(this.emit({ kind: "finger_detected", pulse_id: this.pulseId }));
      return messages;
    }
    const countdown = /^Time remaining:\s*(\d+)\s+seconds\s*$/i.exec(line);
    if (countdown && this.activePulse) {
      const seconds = Number(countdown[1]);
      return seconds <= 15
        ? [
            this.emit({
              kind: "pulse_countdown",
              pulse_id: this.pulseId,
              remaining_seconds: seconds,
            }),
          ]
        : [];
    }
    if (line.includes("Signal stabilized") && this.activePulse) {
      this.data.status = "pulse_collecting";
      return [this.emit({ kind: "pulse_collecting", pulse_id: this.pulseId })];
    }
    if (
      (line.includes("PULSE FINAL RESULT") || line.includes("FINAL ACCEPTED RESULT")) &&
      this.activePulse
    ) {
      return [this.emit({ kind: "pulse_processing", pulse_id: this.pulseId })];
    }
    if (
      /Finger removed!|Measurement cancelled\.|Unable to obtain stable (?:heart rate|pulse reading)|SpO2 was unstable/.test(
        line,
      )
    ) {
      return [this.failPulse("Finger removed or signal unstable. Remove your finger, then retry.")];
    }
    if (line.includes("MAX30102 ready for next measurement")) {
      this.activePulse = false;
      this.data.status = "ready";
      return [this.emit({ kind: "pulse_ready" })];
    }
    if (line.startsWith("MAX30102: ERROR")) {
      this.activePulse = false;
      this.data.status = "pulse_unavailable";
      return [
        this.emit({
          kind: "pulse_unavailable",
          message: "ESP32 could not detect the MAX30102 sensor. Check its power and wiring.",
        }),
      ];
    }
    if (line === "MAX30102: OK") {
      this.data.status = "ready";
      return [this.emit({ kind: "pulse_ready" })];
    }
    if (line === "VITAL-HUB SENSOR DATA") {
      // This firmware reads scalars before blocking for the pulse test.
      // Its first text frame after the test contains those older samples.
      this.discardFrame = this.discardNextFrame;
      this.discardNextFrame = false;
      return [];
    }
    if (line.startsWith("{")) {
      let json;
      try {
        json = JSON.parse(line);
      } catch {
        return [];
      }
      if (!json || typeof json !== "object" || Array.isArray(json)) return [];
      if ("heart_rate_bpm" in json || "spo2_percent" in json) {
        if (!this.activePulse) return [];
        const bpm = json.heart_rate_bpm,
          spo2 = json.spo2_percent;
        if (
          json.status !== "success" ||
          !finite(bpm) ||
          !finite(spo2) ||
          bpm < 45 ||
          bpm > 180 ||
          spo2 < 70 ||
          spo2 > 100
        ) {
          return [
            this.failPulse(
              "ESP32 returned an incomplete or invalid BPM/SpO2 result. Please retry.",
            ),
          ];
        }
        this.activePulse = false;
        this.data.heart_rate_bpm = bpm;
        this.data.spo2_percent = spo2;
        this.data.status = "success";
        return [
          this.emit({
            kind: "pulse_complete",
            pulse_id: this.pulseId,
            heart_rate_bpm: bpm,
            spo2_percent: spo2,
          }),
        ];
      }
      return [
        ["weight", json.weight_kg],
        ["height", json.height_cm],
        ["temperature", json.temperature_c ?? json.skin_temp_c],
      ]
        .filter(([, value]) => finite(value))
        .map(([sensor, value]) => this.measurement(sensor, value));
    }
    const match = /^(Weight|Height|Temperature)\s*:\s*(-?\d+(?:\.\d+)?)\s*(kg|cm|C)\s*$/i.exec(
      line,
    );
    if (match && !this.discardFrame && !this.activePulse) {
      const sensor = match[1].toLowerCase();
      if (
        match[2] &&
        match[3].toLowerCase() === { weight: "kg", height: "cm", temperature: "c" }[sensor]
      ) {
        return [this.measurement(sensor, Number(match[2]))];
      }
    }
    return [];
  }
}

module.exports = { SensorProtocol };
