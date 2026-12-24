import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { BpPrototypeService, BpRetryReadyError } from "../src/app/lib/bpPrototype.ts";
const { BpProtocol } = createRequire(import.meta.url)("../bp-server/protocol.cjs");
const result = {
  status: "complete",
  firmware: "8.2.3",
  prototype: true,
  systolic_mmhg: 119,
  diastolic_mmhg: 78,
  map_mmhg: 92,
  pulse_bpm: 73,
  measurement_valid: true,
  clinical_validated: false,
  released: false,
  ready_for_start: false,
};
const release = {
  event: "cuff_release",
  prototype: true,
  released: true,
  ready_for_start: true,
  pressure_mmhg: 0.4,
};
function setup(version = "8.2.3", existingBridge, startMarker = true) {
  const bridge = existingBridge ?? new BpProtocol();
  bridge.connected = true;
  if (!existingBridge) bridge.process(`VITAL-HUB BP V${version} QUALITY READY`);
  assert.equal(bridge.identified, true);
  const progress = [],
    commands = [];
  const send = (packet) => socket.onmessage?.({ data: JSON.stringify(packet) });
  const socket = {
    close() {},
    send(message) {
      commands.push(message);
      send(bridge.begin());
    },
  };
  const service = new BpPrototypeService("ws://test:8082", () => socket);
  const promise = service.startMeasurement(new AbortController().signal, (p) => progress.push(p));
  send(bridge.snapshot());
  const feed = (value) =>
    bridge.process(typeof value === "string" ? value : JSON.stringify(value)).forEach(send);
  if (startMarker) feed("VITAL-HUB BP MEASUREMENT");
  return { bridge, feed, promise, commands, progress, deliver: send };
}

test("missing text start marker: inflation JSON starts the web display and two runs complete", async () => {
  let bridge;
  for (const systolic of [124.4, 118.2]) {
    const f = setup("8.2.4", bridge, false);
    f.feed({ ...result, systolic_mmhg: 150 }); // Stale result cannot start this run.
    f.feed({ status: "measuring", stage: "deflating", pressure_mmhg: 55, prototype: true });
    f.feed(release);
    assert.equal(f.bridge.started, false);
    assert.equal(f.bridge.pendingResult, null);
    f.feed({ status: "measuring", stage: "inflating", pressure_mmhg: 12.3, prototype: true });
    assert.equal(f.progress.at(-1).pressure, 12.3);
    assert.equal(f.bridge.started, true);
    f.feed({ ...result, firmware: "8.2.4", systolic_mmhg: systolic });
    assert.throws(() => f.bridge.begin());
    f.feed({ ...release, released: false, ready_for_start: false, pressure_mmhg: 1.96 });
    assert.equal(f.bridge.snapshot().ready, false);
    f.feed({ ...release, pressure_mmhg: 0.94 });
    assert.equal((await f.promise).systolic, systolic);
    assert.equal(f.commands.length, 1);
    bridge = f.bridge;
  }
});

test("unsolicited inflation cannot start a run or unlock a fault", () => {
  const bridge = new BpProtocol();
  bridge.connected = true;
  bridge.process("VITAL-HUB BP V8.2.4 QUALITY READY");
  const frame = JSON.stringify({
    status: "measuring",
    stage: "inflating",
    pressure_mmhg: 15,
    prototype: true,
  });
  assert.deepEqual(bridge.process(frame), []);
  bridge.begin();
  bridge.fail("USB fault");
  assert.deepEqual(bridge.process(frame), []);
  assert.equal(bridge.snapshot().ready, false);
  assert.equal(bridge.snapshot().event.message, "USB fault");
});

test("V8.2.5 movement advisories preserve valid results and do not bypass invalid results", async () => {
  for (const movement_assessment of [
    "disturbance_suspected",
    "no_disturbance_flagged",
    "insufficient_data",
  ]) {
    const advisory = {
      movement_assessment,
      movement_assessment_mode: "advisory",
      movement_episodes: 2,
      movement_flagged_samples: 4,
      movement_eligible_samples: 500,
      movement_excluded_samples: 12,
      movement_max_step_mmhg: 1.8,
    };
    const f = setup("8.2.5");
    f.feed({ ...result, firmware: "8.2.5", build: "2026-11-18-movement-advisory-1", ...advisory });
    assert.equal(f.bridge.snapshot().ready, false);
    assert.throws(() => f.bridge.begin());
    f.feed(release);
    assert.equal((await f.promise).systolic, 119);
    const redo = setup("8.2.5", f.bridge);
    redo.feed({
      ...result,
      ...advisory,
      firmware: "8.2.5",
      status: "error",
      reason: "not_enough_peaks",
      measurement_valid: false,
      systolic_mmhg: null,
      diastolic_mmhg: null,
      map_mmhg: null,
      pulse_bpm: null,
    });
    assert.equal(redo.progress.at(-1).state, "awaiting_release");
    redo.feed(release);
    await assert.rejects(redo.promise, BpRetryReadyError);
  }
});

test("V8.2.5 help banner identifies board; unsupported future versions remain unrecognized", () => {
  for (const suffix of ["", " READY"]) {
    const bridge = new BpProtocol();
    bridge.connected = true;
    bridge.process(` VITAL-HUB BP V8.2.5 QUALITY${suffix} `);
    assert.equal(bridge.snapshot().ready, true);
    assert.equal(bridge.hasIndependentRelease(), true);
  }
  const bridge = new BpProtocol();
  bridge.connected = true;
  bridge.process("VITAL-HUB BP V8.2.6 QUALITY READY");
  assert.equal(bridge.snapshot().ready, false);
});

test("reopening the BP page reports the service's actual fault without sending start", async () => {
  const bridge = new BpProtocol();
  bridge.fail("The BP ESP32 did not confirm that measurement started.");
  const commands = [];
  const socket = {
    close() {},
    send(message) {
      commands.push(message);
    },
  };
  const service = new BpPrototypeService("ws://test:8082", () => socket);
  const promise = service.startMeasurement(new AbortController().signal, () => {});
  socket.onmessage({ data: JSON.stringify(bridge.snapshot()) });
  await assert.rejects(promise, /did not confirm/);
  assert.equal(commands.length, 0);
});

test("deflation timeout before start acknowledgment cannot authorize a retry", async () => {
  const f = setup("8.2.4", undefined, false);
  f.feed("ERROR: Deflation timeout.");
  await assert.rejects(f.promise, (error) => !(error instanceof BpRetryReadyError));
  f.feed(release);
  assert.equal(f.bridge.snapshot().ready, false);
});

test("web deflation release wait expires at 35s even after repeated errors", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup("8.2.4");
  f.feed("ERROR: Deflation timeout.");
  const rejected = assert.rejects(
    f.promise,
    (error) => !(error instanceof BpRetryReadyError) && /timed out/.test(error.message),
  );
  t.mock.timers.tick(30_000);
  f.feed("ERROR: Deflation timeout.");
  t.mock.timers.tick(5_000);
  await rejected;
  assert.equal(f.commands.length, 1);
});

test("V8.2.4 logged early result survives release warning and supports a second web run", async () => {
  const f = setup("8.2.4");
  // Nov 14 14:44:11: capture complete, but the firmware is still releasing.
  f.feed({
    ...result,
    firmware: "8.2.4",
    systolic_mmhg: 113.9,
    diastolic_mmhg: 76,
    map_mmhg: 87.5,
    pulse_bpm: 77,
    release_reason: "release_pending",
  });
  // 14:44:21: the release check briefly fails; this must not discard the capture.
  f.feed({
    event: "release_warning",
    prototype: true,
    released: false,
    release_reason: "release_unconfirmed",
    ready_for_start: false,
  });
  f.feed({
    ...release,
    released: false,
    ready_for_start: false,
    pressure_mmhg: 1.5,
    release_reason: "release_unconfirmed",
  });
  assert.equal(f.bridge.active, true);
  assert.equal(f.bridge.pendingResult.systolic, 113.9);
  assert.equal(f.bridge.snapshot().ready, false);
  assert.equal(f.bridge.locked, false);
  assert.throws(() => f.bridge.begin());
  assert.equal(f.commands.length, 1);
  // 14:44:22: only this explicit confirmation completes the browser request.
  f.feed({ ...release, pressure_mmhg: 1.76 });
  assert.equal((await f.promise).systolic, 113.9);
  assert.equal(f.bridge.snapshot().ready, true);
  assert.equal(f.bridge.active, false);

  const redo = setup("8.2.4", f.bridge);
  redo.feed({ ...result, firmware: "8.2.4", systolic_mmhg: 117 });
  assert.equal(redo.bridge.active, true);
  assert.equal(redo.bridge.snapshot().ready, false);
  redo.feed(release);
  assert.equal((await redo.promise).systolic, 117);
  assert.equal(redo.commands.length, 1);
  assert.equal(redo.bridge.runId, 2);
  assert.equal(redo.bridge.snapshot().ready, true);
});
for (const version of ["8.2.3", "8.2.4", "8.2.5"]) {
  test(`V${version} logged deflation timeout waits 20s for release then offers manual retry`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const f = setup(version);
    f.feed({ status: "measuring", stage: "deflating", pressure_mmhg: 59.4, prototype: true });
    f.feed("ERROR: Deflation timeout.");
    f.feed({ status: "error", reason: "deflation_timeout", prototype: true });
    assert.equal(f.progress.at(-1).state, "awaiting_release");
    assert.throws(() => f.bridge.begin(), /not ready/);
    t.mock.timers.tick(10_000);
    f.feed({ event: "release_warning", released: false, ready_for_start: false, prototype: true });
    f.feed({
      ...release,
      released: false,
      ready_for_start: false,
      pressure_mmhg: 4.26,
      reason: "deflation_timeout",
      measurement_valid: false,
    });
    f.feed(result); // A late result must not save an aborted acquisition.
    assert.equal(f.bridge.pendingResult, null);
    t.mock.timers.tick(10_000);
    assert.equal(f.commands.length, 1);
    f.feed({
      ...release,
      pressure_mmhg: 1.55,
      reason: "deflation_timeout",
      measurement_valid: false,
    });
    await assert.rejects(
      f.promise,
      (error) =>
        error instanceof BpRetryReadyError && /Deflation took too long/.test(error.message),
    );
    assert.equal(f.bridge.snapshot().ready, true);
    const redo = setup(version, f.bridge);
    redo.feed({ ...result, firmware: version });
    redo.feed(release);
    assert.equal((await redo.promise).systolic, 119);
    assert.equal(redo.bridge.runId, 2);
  });

  test(`V${version} JSON-first deflation timeout still requires all release checks`, async () => {
    const f = setup(version);
    f.feed({ status: "error", reason: "deflation_timeout", prototype: true });
    f.feed("ERROR: Deflation timeout.");
    for (const invalid of [
      { ...release, released: false },
      { ...release, ready_for_start: false },
      { ...release, pressure_mmhg: 4.26 },
      { ...release, pressure_mmhg: null },
    ]) {
      f.feed(invalid);
      assert.equal(f.bridge.snapshot().ready, false);
    }
    f.feed(release);
    await assert.rejects(f.promise, BpRetryReadyError);
  });

  test(`V${version} deflation recovery cannot clear a subsequent hardware fault`, async () => {
    for (const fault of [
      "ERROR: pressure fault",
      { status: "error", reason: "pressure_sensor_fault", prototype: true },
    ]) {
      const f = setup(version);
      f.feed("ERROR: Deflation timeout.");
      f.feed(fault);
      await assert.rejects(f.promise, (error) => !(error instanceof BpRetryReadyError));
      f.feed("ERROR: Deflation timeout.");
      f.feed({ status: "error", reason: "deflation_timeout", prototype: true });
      f.feed(release);
      assert.equal(f.bridge.snapshot().ready, false);
      assert.throws(() => f.bridge.begin());
    }
  });

  test(`V${version} valid capture reaches existing web client only after later confirmed release`, async () => {
    const f = setup(version);
    f.feed(release); // Earlier release cannot authorize a future result.
    f.feed({ event: "release_warning", prototype: true, released: false, ready_for_start: false });
    f.feed({ ...result, firmware: version });
    assert.equal(f.bridge.active, true);
    assert.throws(() => f.bridge.begin());
    for (const event of [
      { ...release, released: false },
      { ...release, ready_for_start: false },
      { ...release, pressure_mmhg: 5 },
      { ...release, pressure_mmhg: null },
    ]) {
      f.feed(event);
      assert.equal(f.bridge.active, true);
    }
    f.feed(release);
    assert.equal((await f.promise).systolic, 119);
    assert.equal(f.bridge.snapshot().ready, true);
    assert.equal(f.bridge.active, false);
    assert.equal(f.commands.length, 1);
    assert.doesNotThrow(() => f.bridge.begin());
  });
  test(`V${version} null capture retries after release without restarting service`, async () => {
    const f = setup(version);
    f.feed({
      ...result,
      status: "error",
      reason: "sampling_overrun",
      systolic_mmhg: null,
      diastolic_mmhg: null,
      pulse_bpm: null,
      measurement_valid: false,
    });
    assert.equal(f.progress.at(-1).state, "awaiting_release");
    f.feed({ ...release, released: false });
    assert.throws(() => f.bridge.begin());
    f.feed(release);
    await assert.rejects(f.promise, BpRetryReadyError);
    assert.equal(f.commands.length, 1);
    assert.doesNotThrow(() => f.bridge.begin());
  });
  test(`V${version} hard faults, timeout and reboot discard pending results and cannot unlock`, async () => {
    for (const fault of ["timeout", "reboot", "pressure_limit"]) {
      const f = setup(version);
      f.feed({ ...result, firmware: version });
      if (fault === "timeout") {
        const packet = f.bridge.fail("Release timed out");
        f.feed(release);
        assert.equal(f.bridge.snapshot().ready, false);
        assert.equal(f.bridge.pendingResult, null);
        f.deliver(packet);
        await assert.rejects(f.promise, /Release timed out/);
      } else {
        f.feed(
          fault === "reboot"
            ? `VITAL-HUB BP V${version} QUALITY READY`
            : { status: "error", reason: fault, prototype: true },
        );
        await assert.rejects(f.promise);
        f.feed(release);
        assert.equal(f.bridge.snapshot().ready, false);
        assert.equal(f.bridge.pendingResult, null);
      }
    }
  });
}
