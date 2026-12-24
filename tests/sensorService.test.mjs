import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { SensorService } from "../src/app/lib/sensorService.ts";
const { SensorProtocol } = createRequire(import.meta.url)("../sensor-server/protocol.cjs");

function setup(now) {
  const bridge = new SensorProtocol();
  const sockets = [];
  const service = new SensorService(
    "ws://test:8081",
    () => {
      const socket = {
        closed: false,
        close() {
          this.closed = true;
        },
        onmessage: null,
        onerror: null,
        onclose: null,
      };
      sockets.push(socket);
      return socket;
    },
    now,
  );
  const send = (packet) => sockets.at(-1)?.onmessage?.({ data: JSON.stringify(packet) });
  const feed = (line) => bridge.process(line).forEach(send);
  return { bridge, sockets, service, send, feed, snapshot: () => send(bridge.snapshot()) };
}

for (const [sensor, line, value, unit] of [
  ["temperature", "Temperature : 36.5 C", 36.5, "C"],
  ["height", "Height : 170.2 cm", 170.2, "cm"],
  ["weight", "Weight : 64.3 kg", 64.3, "kg"],
]) {
  test(`fresh ${sensor} reaches existing measurement interface`, async () => {
    const f = setup();
    const promise = f.service.takeMeasurement(sensor);
    f.snapshot();
    f.feed(line);
    const result = await promise;
    assert.equal(result.value, value);
    assert.equal(result.unit, unit);
    assert.equal(f.sockets[0].closed, true);
  });
}

test("connection snapshot and other-sensor broadcasts never count as a fresh reading", async () => {
  const f = setup();
  f.bridge.process("Temperature : 36.1 C");
  let complete = false;
  const result = f.service.takeMeasurement("temperature").then((value) => {
    complete = true;
    return value;
  });
  f.snapshot();
  f.feed("Weight : 60 kg");
  await Promise.resolve();
  assert.equal(complete, false);
  f.feed("Temperature : 36.1 C"); // Same number, but genuinely a new serial sample.
  assert.equal((await result).value, 36.1);
});

test("real pulse protocol drives detection, 15-second countdown and paired result", async () => {
  const f = setup(),
    events = [];
  const result = f.service.takePulseMeasurement(new AbortController().signal, (p) =>
    events.push(p),
  );
  f.snapshot();
  f.feed("HEART RATE + SPO2 TEST");
  f.feed("Finger detected.");
  f.feed("Time remaining: 15 seconds");
  f.feed("Signal stabilized.");
  f.feed("Time remaining: 4 seconds");
  f.feed("PULSE FINAL RESULT");
  f.feed('{"status":"success","heart_rate_bpm":78,"spo2_percent":98}');
  const reading = await result;
  assert.equal(reading.heartRate, 78);
  assert.equal(reading.spo2, 98);
  assert.ok(events.some((p) => p.state === "detected"));
  assert.deepEqual(
    events.filter((p) => p.state === "measuring").map((p) => p.remainingSeconds),
    [15, 4],
  );
  assert.equal(events.at(-1).state, "complete");
});

test("cached previous pulse, repeated text and success markers cannot complete a new test", async () => {
  const f = setup();
  f.bridge.process("Finger detected.");
  f.bridge.process('{"status":"success","heart_rate_bpm":72,"spo2_percent":99}');
  let complete = false;
  const result = f.service.takePulseMeasurement(new AbortController().signal).then((r) => {
    complete = true;
    return r;
  });
  f.snapshot();
  f.feed("Heart Rate : 72 BPM");
  f.feed("SpO2 : 99 %");
  f.feed("FINAL ACCEPTED RESULT");
  await Promise.resolve();
  assert.equal(complete, false);
  f.feed("Finger detected.");
  f.feed("FINAL ACCEPTED RESULT");
  await Promise.resolve();
  assert.equal(complete, false);
  f.feed('{"status":"success","heart_rate_bpm":77,"spo2_percent":97}');
  assert.equal((await result).heartRate, 77);
});

test("joining an already running finger test requires a new detection cycle", async () => {
  const f = setup();
  f.bridge.process("Finger detected.");
  const states = [];
  const controller = new AbortController();
  const promise = f.service.takePulseMeasurement(controller.signal, (p) => states.push(p.state));
  const rejected = assert.rejects(promise, { name: "AbortError" });
  f.snapshot();
  f.feed("Time remaining: 12 seconds");
  f.feed('{"status":"success","heart_rate_bpm":72,"spo2_percent":99}');
  assert.equal(states.at(-1), "remove_finger");
  controller.abort();
  await rejected;
});

test("failure and partial pulse JSON reject without producing results", async () => {
  for (const failure of [
    "Measurement cancelled.",
    "Unable to obtain stable pulse reading.",
    '{"status":"success","heart_rate_bpm":72}',
  ]) {
    const f = setup();
    const result = f.service.takePulseMeasurement(new AbortController().signal);
    const rejected = assert.rejects(result, /unstable|incomplete|invalid/);
    f.snapshot();
    f.feed("Finger detected.");
    f.feed(failure);
    await rejected;
  }
});

test("old bridge produces actionable upgrade error instead of accepting its cache", async () => {
  const f = setup();
  const result = f.service.takeMeasurement("height");
  const rejected = assert.rejects(result, /server needs updating/);
  f.send({ type: "sensor_update", height_cm: 170, status: "measuring" });
  await rejected;
});

test("invalid sensor reading fails, never substituted with a default", async () => {
  const f = setup();
  const result = f.service.takeMeasurement("temperature");
  const rejected = assert.rejects(result, /outside the accepted/);
  f.snapshot();
  f.feed("Temperature : 0 C");
  await rejected;
});

test("disconnect rejects; retry creates a fresh connection", async () => {
  const f = setup();
  const result = f.service.takeMeasurement("weight");
  const rejected = assert.rejects(result, /disconnected/);
  f.snapshot();
  f.sockets[0].onclose();
  await rejected;
  const retry = f.service.takeMeasurement("weight");
  f.snapshot();
  f.feed("Weight : 65 kg");
  assert.equal((await retry).value, 65);
  assert.equal(f.sockets.length, 2);
});

test("abort closes connection and does not accept later messages", async () => {
  const f = setup(),
    controller = new AbortController();
  const result = f.service.takeMeasurement("height", controller.signal);
  const rejected = assert.rejects(result, { name: "AbortError" });
  controller.abort();
  await rejected;
  assert.equal(f.sockets[0].closed, true);
  assert.equal(f.sockets[0].onmessage, null);
});

test("timeout rejects and cleans up idle connection", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  const result = f.service.takeMeasurement("height");
  const rejected = assert.rejects(result, /No fresh height/);
  f.snapshot();
  t.mock.timers.tick(20_000);
  await rejected;
  assert.equal(f.sockets[0].closed, true);
});

test("serial disconnect snapshot refuses cached results immediately", async () => {
  const f = setup();
  f.bridge.connectionError();
  const result = f.service.takeMeasurement("temperature");
  const rejected = assert.rejects(result, /serial connection is unavailable/);
  f.snapshot();
  await rejected;
});

// Exact report framing used by the supplied MAX30102 MeasurementSession firmware.
const report = (f, ...lines) => {
  f.feed("---------- VITAL-HUB ----------");
  lines.forEach(f.feed);
  f.feed("-------------------------------");
};
const ready = (f) =>
  report(f, "Status       : Place finger to start", "Heart rate   : -- BPM", "Oxygen (SpO2): -- %");
const counting = (f, n = 10) =>
  report(
    f,
    "Height       : 170.2 cm",
    "Measuring    : " + n + " s remaining",
    "Heart rate   : -- BPM",
    "Oxygen (SpO2): -- %",
  );
const completeReport = (f) =>
  report(
    f,
    "Status       : Measurement complete",
    "Heart rate   : 78 BPM",
    "Oxygen (SpO2): 98 %",
    "Remove finger, then place it again.",
  );

test("MAX30102 text reports deliver a fresh paired reading and 10-second progress", async () => {
  const f = setup(),
    states = [];
  const result = f.service.takePulseMeasurement(new AbortController().signal, (p) =>
    states.push(p),
  );
  f.snapshot();
  ready(f);
  counting(f);
  counting(f, 2);
  completeReport(f);
  assert.deepEqual((({ heartRate, spo2 }) => ({ heartRate, spo2 }))(await result), {
    heartRate: 78,
    spo2: 98,
  });
  assert.deepEqual(
    states.filter((p) => p.state === "measuring").map((p) => p.remainingSeconds),
    [10, 2],
  );
});

test("completed text reports cannot leak a previous patient's reading into a new attempt", async () => {
  const f = setup();
  ready(f);
  counting(f);
  completeReport(f);
  let accepted = false;
  const result = f.service.takePulseMeasurement(new AbortController().signal).then((r) => {
    accepted = true;
    return r;
  });
  f.snapshot();
  completeReport(f);
  completeReport(f);
  await Promise.resolve();
  assert.equal(accepted, false);
  ready(f);
  counting(f);
  completeReport(f);
  assert.equal((await result).spo2, 98);
});

test("joining a text countdown midway ignores its completion until a new finger cycle", async () => {
  const f = setup();
  ready(f);
  counting(f);
  let accepted = false;
  const result = f.service.takePulseMeasurement(new AbortController().signal).then((r) => {
    accepted = true;
    return r;
  });
  f.snapshot();
  counting(f, 3);
  completeReport(f);
  await Promise.resolve();
  assert.equal(accepted, false);
  ready(f);
  counting(f);
  completeReport(f);
  await result;
});

test("retry and incomplete optical reports never accept a partial pair", async () => {
  for (const status of [
    "Oxygen unavailable - retry",
    "Sensor data stopped - retry",
    "Readings unstable - retry",
    "Measurement complete",
  ]) {
    const f = setup();
    const result = f.service.takePulseMeasurement(new AbortController().signal);
    const rejected = assert.rejects(result, /retry|invalid/i);
    f.snapshot();
    ready(f);
    counting(f);
    report(f, "Status : " + status, "Heart rate : 78 BPM", "Oxygen (SpO2): Unavailable");
    await rejected;
  }
});

test("truncated optical reports do not combine values across frames", async () => {
  const f = setup(),
    controller = new AbortController();
  const result = f.service.takePulseMeasurement(controller.signal);
  const rejected = assert.rejects(result, /invalid/i);
  f.snapshot();
  ready(f);
  counting(f);
  f.feed("---------- VITAL-HUB ----------");
  f.feed("Status : Measurement complete");
  f.feed("Heart rate : 78 BPM");
  report(f, "Status : Measurement complete", "Oxygen (SpO2): 98 %");
  await rejected;
});

test("current firmware scalar reports remain available while optical measurement is running", async () => {
  const f = setup();
  ready(f);
  counting(f);
  const result = f.service.takeMeasurement("height");
  f.snapshot();
  counting(f, 9);
  assert.equal((await result).value, 170.2);
});

test("bridge starting midway through a report requires a ready state first", () => {
  const f = setup();
  counting(f, 5);
  completeReport(f);
  assert.equal(f.bridge.snapshot().heart_rate_bpm, null);
});

const continuous = (f, status, bpm = "--", spo2 = "--") =>
  report(
    f,
    `Status       : ${status}`,
    `Heart rate   : ${bpm} BPM`,
    `Oxygen (SpO2): ${spo2} %`,
    "Correlation  : 0.95 (minimum 0.90)",
  );

const timedSetup = (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  return setup(() => Date.now());
};
const capture = (t, f, bpm, spo2) => {
  continuous(f, "Live measurement", bpm, spo2);
  for (let second = 1; second < 10; second++) {
    t.mock.timers.tick(1000);
    continuous(f, "Live measurement", bpm, spo2);
  }
  t.mock.timers.tick(1000);
};

test("first complete pair starts ten seconds; the latest fresh pair becomes final", async (t) => {
  const f = timedSetup(t),
    states = [];
  const result = f.service.takePulseMeasurement(new AbortController().signal, (p) =>
    states.push(p),
  );
  f.snapshot();
  continuous(f, "No finger detected");
  continuous(f, "Stabilizing signal");
  continuous(f, "Collecting pulse waveform");
  continuous(f, "Adjust finger - signal saturated");
  continuous(f, "Low signal quality - keep still");
  t.mock.timers.tick(5000); // Acquisition time is not part of the countdown.
  assert.ok(states.every((p) => p.state !== "capturing"));
  continuous(f, "Live measurement", 83, 97.6);
  assert.equal(states.at(-1).remainingSeconds, 10);
  for (let second = 1; second < 10; second++) {
    t.mock.timers.tick(1000);
    continuous(f, "Live measurement", 83 + second, 98.2);
    assert.equal(states.at(-1).remainingSeconds, 10 - second);
  }
  assert.deepEqual(states.at(-1).liveReading, { heartRate: 92, spo2: 98.2 });
  t.mock.timers.tick(1000);
  const reading = await result;
  assert.equal(reading.heartRate, 92);
  assert.equal(reading.spo2, 98.2);
  assert.deepEqual(
    states
      .filter((p) =>
        ["stabilizing", "collecting", "adjust_finger", "low_quality"].includes(p.state),
      )
      .map((p) => p.state),
    ["stabilizing", "collecting", "adjust_finger", "low_quality"],
  );
  assert.ok(states.every((p) => p.state !== "measuring"));
  assert.equal(states.at(-1).state, "complete");
});

test("continuous redo ignores the ongoing live stream until removal and replacement", async (t) => {
  const f = timedSetup(t);
  const first = f.service.takePulseMeasurement(new AbortController().signal);
  f.snapshot();
  continuous(f, "No finger detected");
  capture(t, f, 80, 99);
  await first;
  let accepted = false;
  const states = [];
  const redo = f.service
    .takePulseMeasurement(new AbortController().signal, (p) => states.push(p.state))
    .then((r) => {
      accepted = true;
      return r;
    });
  f.snapshot();
  continuous(f, "Live measurement", 81, 98);
  continuous(f, "Stabilizing signal");
  continuous(f, "Live measurement", 82, 98);
  await Promise.resolve();
  assert.equal(accepted, false);
  assert.equal(states.at(-1), "remove_finger");
  continuous(f, "No finger detected");
  continuous(f, "Stabilizing signal");
  capture(t, f, 79, 97);
  assert.equal((await redo).heartRate, 79);
});

test("joining a continuous cycle midstream cannot capture it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  for (const alreadyRunning of [false, true]) {
    const f = setup(() => Date.now());
    if (alreadyRunning) {
      continuous(f, "No finger detected");
      continuous(f, "Stabilizing signal");
    }
    let accepted = false;
    const result = f.service.takePulseMeasurement(new AbortController().signal).then((r) => {
      accepted = true;
      return r;
    });
    f.snapshot();
    continuous(f, "Collecting pulse waveform");
    continuous(f, "Live measurement", 83, 99);
    await Promise.resolve();
    assert.equal(accepted, false);
    continuous(f, "No finger detected");
    capture(t, f, 84, 98);
    assert.equal((await result).heartRate, 84);
  }
});

test("continuous capture ignores partial, invalid and poor-quality pairs and waveform CSV", async (t) => {
  const f = timedSetup(t);
  let accepted = false;
  const result = f.service.takePulseMeasurement(new AbortController().signal).then((r) => {
    accepted = true;
    return r;
  });
  f.snapshot();
  continuous(f, "No finger detected");
  continuous(f, "Low signal quality - keep still", 80, 98);
  continuous(f, "Live measurement", 80);
  continuous(f, "Live measurement", "--", 98);
  continuous(f, "Live measurement", 0, 98);
  continuous(f, "Live measurement", 80, 101);
  f.feed("# WAVEFORM_BEGIN");
  f.feed("1,1000,30000,20000,0,0,80,80,98,1,1,3");
  f.feed("# WAVEFORM_END");
  await Promise.resolve();
  assert.equal(accepted, false);
  capture(t, f, 80, 98);
  await result;
});

test("sensor data loss invalidates the continuous cycle, then a fresh cycle can recover", async (t) => {
  const f = timedSetup(t),
    states = [];
  let accepted = false;
  const result = f.service
    .takePulseMeasurement(new AbortController().signal, (p) => states.push(p.state))
    .then((r) => {
      accepted = true;
      return r;
    });
  f.snapshot();
  continuous(f, "No finger detected");
  continuous(f, "Stabilizing signal");
  continuous(f, "Waiting for sensor");
  assert.equal(states.at(-1), "sensor_waiting");
  continuous(f, "Live measurement", 81, 98);
  await Promise.resolve();
  assert.equal(accepted, false);
  continuous(f, "No finger detected");
  capture(t, f, 82, 99);
  assert.equal((await result).heartRate, 82);
});

test("continuous acquisition times out with retry guidance and closes its subscription", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = setup();
  const result = f.service.takePulseMeasurement(new AbortController().signal);
  const rejected = assert.rejects(result, /45 seconds.*try again/);
  f.snapshot();
  continuous(f, "No finger detected");
  continuous(f, "Low signal quality - keep still");
  t.mock.timers.tick(45_000);
  await rejected;
  assert.equal(f.sockets[0].closed, true);
});

for (const interruption of [
  "Low signal quality - keep still",
  "Adjust finger - signal saturated",
  "No finger detected",
  "Live measurement",
]) {
  test(`countdown restarts after ${interruption}, without retaining an earlier pair`, async (t) => {
    const f = timedSetup(t),
      states = [];
    let accepted = false;
    const result = f.service
      .takePulseMeasurement(new AbortController().signal, (p) => states.push(p))
      .then((r) => {
        accepted = true;
        return r;
      });
    f.snapshot();
    continuous(f, "No finger detected");
    continuous(f, "Live measurement", 80, 98);
    t.mock.timers.tick(1000);
    continuous(f, "Live measurement", 81, 99);
    t.mock.timers.tick(1000);
    continuous(f, interruption); // Live measurement with missing values is invalid too.
    assert.equal(states.at(-1).liveReading, undefined);
    t.mock.timers.tick(5000);
    continuous(f, "Live measurement", 75, 97);
    assert.equal(states.at(-1).remainingSeconds, 10);
    for (let n = 0; n < 9; n++) {
      t.mock.timers.tick(1000);
      continuous(f, "Live measurement", 76, 96.5);
    }
    await Promise.resolve();
    assert.equal(accepted, false);
    t.mock.timers.tick(1000);
    assert.equal((await result).spo2, 96.5);
  });
}

test("an open but silent socket cannot finalize a stale pair", async (t) => {
  const f = timedSetup(t),
    states = [];
  let accepted = false;
  const result = f.service
    .takePulseMeasurement(new AbortController().signal, (p) => states.push(p))
    .then((r) => {
      accepted = true;
      return r;
    });
  f.snapshot();
  continuous(f, "No finger detected");
  continuous(f, "Live measurement", 80, 98);
  t.mock.timers.tick(10_000);
  await Promise.resolve();
  assert.equal(accepted, false);
  assert.equal(states.at(-1).state, "sensor_waiting");
  assert.equal(states.at(-1).liveReading, undefined);
  capture(t, f, 78, 99);
  assert.equal((await result).heartRate, 78);
});

test("aborting an active capture clears its timer and prevents later completion", async (t) => {
  const f = timedSetup(t),
    states = [],
    controller = new AbortController();
  const result = f.service.takePulseMeasurement(controller.signal, (p) => states.push(p));
  const rejected = assert.rejects(result, { name: "AbortError" });
  f.snapshot();
  continuous(f, "No finger detected");
  continuous(f, "Live measurement", 80, 98);
  controller.abort();
  await rejected;
  const count = states.length;
  t.mock.timers.tick(20_000);
  assert.equal(states.length, count);
  assert.equal(f.sockets[0].closed, true);
});
