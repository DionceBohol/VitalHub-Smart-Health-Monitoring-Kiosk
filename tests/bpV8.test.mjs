import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { BpPrototypeService, BpRetryReadyError } from "../src/app/lib/bpPrototype.ts";
const { BpProtocol } = createRequire(import.meta.url)("../bp-server/protocol.cjs");
const result = {
  status: "complete",
  firmware: "8.2.2",
  reason: null,
  systolic_mmhg: 119.5,
  diastolic_mmhg: 79.5,
  map_mmhg: 93,
  pulse_bpm: 73,
  measurement_valid: true,
  clinical_validated: false,
  prototype: true,
  adc_samples_per_read: 1,
  skipped_live_frames: 2,
};
const release = {
  event: "cuff_release",
  released: true,
  ready_for_start: true,
  pressure_mmhg: 0.3,
  prototype: true,
};
function setup(existingBridge) {
  const bridge = existingBridge || new BpProtocol();
  bridge.connected = true;
  if (!existingBridge) bridge.process(" VITAL-HUB BP V8.2.2 QUALITY READY");
  assert.equal(bridge.snapshot().ready, true);
  const progress = [],
    commands = [];
  const socket = {
    close() {},
    send(message) {
      assert.deepEqual(JSON.parse(message), { type: "start_bp_prototype" });
      commands.push(message);
      send(bridge.begin());
    },
  };
  const send = (packet) => socket.onmessage?.({ data: JSON.stringify(packet) });
  const feed = (value) =>
    bridge.process(typeof value === "string" ? value : JSON.stringify(value)).forEach(send);
  const service = new BpPrototypeService("ws://test:8082", () => socket);
  const controller = new AbortController();
  const promise = service.startMeasurement(controller.signal, (p) => progress.push(p));
  send(bridge.snapshot());
  return { bridge, progress, feed, promise, commands, controller, send, socket };
}
test("V8.2.2 handshake, pressure, deflation and final estimates reach the web client", async () => {
  const f = setup();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed("STAGE 1: INFLATION");
  f.feed({ status: "measuring", stage: "inflating", pressure_mmhg: 42.5, prototype: true });
  f.feed("STAGE 2: CONTROLLED DEFLATION V8 QUALITY");
  f.feed(result);
  const reading = await f.promise;
  assert.equal(reading.systolic, 119.5);
  assert.equal(reading.diastolic, 79.5);
  assert.equal(reading.valid, false);
  assert.equal(reading.algorithmValid, true);
  assert.ok(f.progress.some((p) => p.pressure === 42.5));
  assert.ok(f.progress.some((p) => p.state === "deflating"));
  assert.deepEqual(
    f.bridge.process(
      JSON.stringify({
        event: "cuff_release",
        released: true,
        ready_for_start: true,
        pressure_mmhg: 0.3,
        prototype: true,
      }),
    ),
    [],
  );
});
test("V8 pre-start release timeout waits for explicit release before allowing retry", async () => {
  const f = setup();
  f.feed({ status: "error", reason: "release_unconfirmed", prototype: true });
  assert.throws(() => f.bridge.begin(), /not ready/);
  assert.equal(f.progress.at(-1).state, "awaiting_release");
  f.feed(release);
  await assert.rejects(f.promise, BpRetryReadyError);
  assert.equal(f.commands.length, 1);
});
test("V8 failed release event is not mistaken for a reading or permission to retry", async () => {
  const f = setup();
  f.feed({
    event: "cuff_release",
    released: false,
    pressure_mmhg: 13.7,
    ready_for_start: false,
    prototype: true,
  });
  assert.throws(() => f.bridge.begin(), /not ready/);
  f.feed({
    event: "cuff_release",
    released: true,
    pressure_mmhg: 0.1,
    ready_for_start: true,
    prototype: true,
  });
  await assert.rejects(f.promise, BpRetryReadyError);
  assert.equal(f.bridge.snapshot().ready, true);
  assert.deepEqual(f.bridge.process(JSON.stringify(result)), []);
});
test("V8 malformed results and reboot remain locked", async () => {
  for (const failure of [
    { ...result, clinical_validated: true },
    { ...result, diastolic_mmhg: "79" },
    "VITAL-HUB BP V8.2.2 QUALITY",
  ]) {
    const f = setup();
    f.feed("VITAL-HUB BP MEASUREMENT");
    f.feed(failure);
    await assert.rejects(f.promise);
    assert.throws(() => f.bridge.begin(), /not ready/);
    assert.deepEqual(f.bridge.process(JSON.stringify(result)), []);
  }
});

test("V8 quality failures wait for release, offer retry, and a manual second run succeeds", async () => {
  for (const failure of [
    { ...result, status: "error", reason: "not_enough_peaks", measurement_valid: false },
    { ...result, measurement_valid: false },
    { ...result, diastolic_mmhg: null },
  ]) {
    const f = setup();
    f.feed("VITAL-HUB BP MEASUREMENT");
    // An earlier confirmation cannot authorize recovery of a later failed run.
    f.feed(release);
    f.feed(failure);
    assert.equal(f.progress.at(-1).state, "awaiting_release");
    assert.equal(f.progress.at(-1).pressure, null);
    assert.throws(() => f.bridge.begin(), /not ready/);
    f.feed(result); // Late result cannot turn this failed attempt into success.
    f.feed(release);
    await assert.rejects(f.promise, BpRetryReadyError);
    assert.equal(f.bridge.snapshot().ready, true);
    assert.equal(f.bridge.active, false);
    assert.equal(f.commands.length, 1); // No automatic reinflation.
    const second = setup(f.bridge); // Represents the next deliberate click.
    second.feed("VITAL-HUB BP MEASUREMENT");
    second.feed(result);
    assert.equal((await second.promise).systolic, 119.5);
    assert.equal(second.bridge.runId, 2);
  }
});

// Exercise the actual error vocabulary of the supplied firmware through BOTH
// the Pi protocol and web client; a new firmware reason must not silently lock
// an otherwise released board as sampling_overrun used to do.
const firmwareSource = readFileSync(
  new URL("../hardware/bp_v8_retry/src/bp.cpp", import.meta.url),
  "utf8",
);
const firmwareQualityReasons = new Set(
  [...firmwareSource.matchAll(/qualityFailure\("([a-z_]+)"\)/g)].map((match) => match[1]),
);
firmwareQualityReasons.add("quality_check_failed");
for (const reason of firmwareQualityReasons) {
  test(`current firmware null result (${reason}) allows a manual retry only after release`, async () => {
    const f = setup();
    f.feed("VITAL-HUB BP MEASUREMENT");
    const failure = {
      ...result,
      status: "error",
      reason,
      measurement_valid: false,
      systolic_mmhg: null,
      diastolic_mmhg: null,
      map_mmhg: null,
      pulse_bpm: null,
      missed_sample_slots: 2,
      max_adc_read_us: 12750,
      skipped_live_frames: 3,
      peaks_detected: 7,
      envelope_points: 0,
    };
    f.feed(failure);
    assert.equal(f.progress.at(-1).state, "awaiting_release");
    assert.throws(() => f.bridge.begin(), /not ready/);
    f.feed(failure); // Repeated firmware error must not turn recovery into a hard lock.
    assert.equal(f.bridge.awaitingRelease, true);
    f.feed({ ...release, pressure_mmhg: 4 });
    assert.throws(() => f.bridge.begin(), /not ready/);
    f.feed(release);
    await assert.rejects(f.promise, BpRetryReadyError); // No null result is returned for saving.
    assert.equal(f.commands.length, 1);
    const next = setup(f.bridge);
    next.feed("VITAL-HUB BP MEASUREMENT");
    next.feed(result);
    assert.equal((await next.promise).diastolic, 79.5);
    assert.equal(next.bridge.runId, 2);
  });
}

test("sampling failure preserves useful timing counters for the Pi log", () => {
  assert.ok(firmwareQualityReasons.has("sampling_overrun"));
  const bridge = new BpProtocol();
  bridge.connected = true;
  bridge.process("VITAL-HUB BP V8.2.2 QUALITY READY");
  bridge.begin();
  bridge.process("VITAL-HUB BP MEASUREMENT");
  const [packet] = bridge.process(
    JSON.stringify({
      status: "error",
      prototype: true,
      reason: "sampling_overrun",
      missed_sample_slots: 4,
      max_adc_read_us: 12000,
      skipped_live_frames: 0,
      peaks_detected: "invalid",
      envelope_points: -1,
    }),
  );
  assert.equal(packet.event.reason, "sampling_overrun");
  assert.deepEqual(packet.event.diagnostics, {
    missed_sample_slots: 4,
    max_adc_read_us: 12000,
    skipped_live_frames: 0,
  });
});

test("V8 recovery requires fresh, explicit ready and near-zero release confirmation", async () => {
  const f = setup();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed({ ...result, measurement_valid: false });
  for (const bad of [
    { ...release, ready_for_start: false },
    { ...release, ready_for_start: undefined },
    { ...release, released: "true" },
    { ...release, pressure_mmhg: 13.7 },
    { ...release, pressure_mmhg: -3 },
    { ...release, pressure_mmhg: null },
    { ...release, pressure_mmhg: "0" },
    { ...release, prototype: false },
  ]) {
    f.feed(bad);
    assert.throws(() => f.bridge.begin(), /not ready/);
  }
  f.feed(release);
  await assert.rejects(f.promise, BpRetryReadyError);
});

test("hard faults during release supersede recovery and cannot be cleared by release", async () => {
  for (const hardFault of [
    { status: "error", reason: "pressure_sensor_fault", prototype: true },
    "VITAL-HUB BP V8.2.2 QUALITY READY",
    "ERROR: pressure fault",
  ]) {
    const f = setup();
    f.feed("VITAL-HUB BP MEASUREMENT");
    f.feed({ ...result, measurement_valid: false });
    f.feed(hardFault);
    await assert.rejects(f.promise, (error) => !(error instanceof BpRetryReadyError));
    f.feed({ status: "error", reason: "release_unconfirmed", prototype: true });
    f.feed({ status: "error", reason: "sampling_overrun", prototype: true });
    f.feed({ ...release, released: false, ready_for_start: false });
    f.feed(release);
    assert.throws(() => f.bridge.begin(), /not ready/);
  }
});

test("Nov 11 Pi log: release timeout at 1.66 then confirmed 1.24 permits a manual next attempt", async () => {
  const f = setup();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed({ status: "measuring", stage: "deflating", pressure_mmhg: 55.3, prototype: true });
  f.feed("Release endpoint reached at 55.0 mmHg");
  f.feed("Opening valve fully.");
  f.feed({ status: "error", reason: "release_unconfirmed", prototype: true });
  f.feed({
    ...release,
    released: false,
    pressure_mmhg: 1.66,
    reason: "release_unconfirmed",
    ready_for_start: false,
  });
  assert.throws(() => f.bridge.begin(), /not ready/); // Near zero alone is insufficient.
  f.feed("Waiting for confirmed cuff release; bp will retry the release check.");
  f.feed({ ...release, pressure_mmhg: 1.24, reason: "release_unconfirmed" });
  f.feed("Ready for a new BP measurement. Send bp to start.");
  await assert.rejects(f.promise, BpRetryReadyError);
  assert.equal(f.progress.at(-1).pressure, 1.24);
  assert.equal(f.commands.length, 1);
  const second = setup(f.bridge);
  second.feed("VITAL-HUB BP MEASUREMENT");
  second.feed(result);
  assert.equal((await second.promise).systolic, 119.5);
});

test("USB failure or bridge release timeout prevents recovery", async () => {
  for (const message of [
    "BP USB disconnected",
    "BP prototype stopped: Cuff release confirmation timed out.",
  ]) {
    const f = setup();
    f.feed("VITAL-HUB BP MEASUREMENT");
    f.feed({ ...result, measurement_valid: false });
    f.send(f.bridge.fail(message));
    await assert.rejects(f.promise, (error) => !(error instanceof BpRetryReadyError));
    f.feed(release);
    assert.throws(() => f.bridge.begin(), /not ready/);
  }
});

test("leaving while awaiting release never starts another run", async () => {
  const f = setup();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed({ ...result, measurement_valid: false });
  f.controller.abort();
  await assert.rejects(f.promise, { name: "AbortError" });
  f.feed(release);
  assert.equal(f.commands.length, 1);
  assert.equal(f.bridge.active, false);
});

test("client does not accept stale or different-run retry readiness", async () => {
  const f = setup();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed({ ...result, measurement_valid: false });
  const sequence = f.bridge.sequence;
  f.send({
    ...f.bridge.snapshot(),
    ready: true,
    event: { kind: "retry_ready", run_id: 1, pressure_mmhg: 0 },
  });
  f.send({
    ...f.bridge.snapshot(),
    sequence: sequence + 1,
    ready: true,
    event: { kind: "retry_ready", run_id: 99, pressure_mmhg: 0 },
  });
  assert.equal(f.socket.onmessage instanceof Function, true);
  f.controller.abort();
  await assert.rejects(f.promise, { name: "AbortError" });
});

test("missing release confirmation ends the web wait without offering retry", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed({ ...result, measurement_valid: false });
  const rejected = assert.rejects(
    f.promise,
    (error) => !(error instanceof BpRetryReadyError) && /timed out/.test(error.message),
  );
  t.mock.timers.tick(20_000);
  await rejected;
  assert.equal(f.commands.length, 1);
  assert.throws(() => f.bridge.begin(), /not ready/);
});
