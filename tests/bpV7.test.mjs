import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { BpPrototypeService } from "../src/app/lib/bpPrototype.ts";
const { BpProtocol } = createRequire(import.meta.url)("../bp-server/protocol.cjs");
const result = {
  status: "complete",
  systolic_mmhg: 120,
  diastolic_mmhg: 80,
  map_mmhg: 93,
  pulse_bpm: 73,
  measurement_valid: true,
  clinical_validated: false,
  prototype: true,
};
function ready() {
  const bridge = new BpProtocol();
  bridge.connected = true;
  bridge.process(" VITAL-HUB BP V7 FINAL READY");
  assert.equal(bridge.snapshot().ready, true);
  return bridge;
}
test("supplied V7 messages flow through bridge and web client, preserving pulse and unvalidated flag", async () => {
  const bridge = ready(),
    progress = [];
  const socket = {
    close() {},
    send(message) {
      assert.deepEqual(JSON.parse(message), { type: "start_bp_prototype" });
      send(bridge.begin());
    },
  };
  const send = (packet) => socket.onmessage({ data: JSON.stringify(packet) });
  const feed = (line) => bridge.process(line).forEach(send);
  const service = new BpPrototypeService("ws://test:8082", () => socket);
  const promise = service.startMeasurement(new AbortController().signal, (p) => progress.push(p));
  send(bridge.snapshot());
  feed(" VITAL-HUB BP MEASUREMENT");
  feed(" STAGE 1: INFLATION");
  feed('{"status":"measuring","stage":"inflation","pressure_mmhg":31,"prototype":true}');
  feed("Holding briefly...");
  feed(" STAGE 2: CONTROLLED DEFLATION V7 FINAL");
  feed(JSON.stringify(result));
  const reading = await promise;
  assert.equal(reading.pulse, 73);
  assert.equal(reading.valid, false);
  assert.equal(reading.algorithmValid, true);
  assert.equal(reading.reason, "prototype_not_clinically_validated");
  assert.ok(progress.some((p) => p.pressure === 31));
  assert.ok(progress.some((p) => p.state === "deflating"));
});
test("V7 errors and reboot lock the bridge and discard late results", () => {
  for (const failure of [
    '{"status":"error","reason":"zero_failed","prototype":true}',
    " VITAL-HUB BP V7 FINAL READY",
  ]) {
    const b = ready();
    b.begin();
    b.process("VITAL-HUB BP MEASUREMENT");
    assert.equal(b.process(failure)[0].event.kind, "error");
    assert.throws(() => b.begin(), /not ready/);
    assert.deepEqual(b.process(JSON.stringify(result)), []);
  }
});
test("unsolicited/pre-start V7 results ignored; failed quality rejects and locks retry", () => {
  const b = ready();
  assert.deepEqual(b.process(JSON.stringify(result)), []);
  b.begin();
  assert.deepEqual(b.process(JSON.stringify(result)), []);
  b.process("VITAL-HUB BP MEASUREMENT");
  const done = b.process(
    JSON.stringify({ ...result, measurement_valid: false, pulse_bpm: null }),
  )[0];
  assert.equal(done.event.kind, "error");
  assert.match(done.event.message, /Measurement failed/);
  assert.throws(() => b.begin(), /not ready/);
});
test("release failure after an abort escalates and cannot unlock the bridge", () => {
  const b = ready();
  b.begin();
  b.process("VITAL-HUB BP MEASUREMENT");
  b.process('{"status":"error","reason":"inflation_stall","prototype":true}');
  const packet = b.process(
    '{"status":"error","reason":"release_not_confirmed","prototype":true}',
  )[0];
  assert.match(packet.event.message, /Do not retry/);
  assert.throws(() => b.begin(), /not ready/);
  assert.deepEqual(b.process(JSON.stringify(result)), []);
});
test("malformed V7 results never bypass format or clinical validation guards", () => {
  for (const invalid of [
    { ...result, clinical_validated: true },
    { ...result, pulse_bpm: "73" },
    { ...result, measurement_valid: undefined },
  ]) {
    const b = ready();
    b.begin();
    b.process("VITAL-HUB BP MEASUREMENT");
    assert.equal(b.process(JSON.stringify(invalid))[0].event.kind, "error");
  }
});
