const test = require("node:test");
const assert = require("node:assert/strict");
const { BpProtocol } = require("../bp-server/protocol.cjs");

function readyBridge() {
  const bridge = new BpProtocol();
  bridge.connected = true;
  bridge.identified = true;
  return bridge;
}

test("a ready BP bridge emits one live run with raw pressure and an explicitly unvalidated result", () => {
  const bridge = readyBridge();
  const started = bridge.begin();
  assert.equal(started.event.kind, "pending");
  assert.equal(started.event.run_id, 1);
  assert.equal(bridge.process("STARTING OSCILLOMETRIC BP DEMO")[0].event.kind, "started");
  const pressure = bridge.process(
    '{"status":"measuring","pressure_mmhg":42.6,"demo_only":true}',
  )[0];
  assert.deepEqual(pressure.event, { kind: "pressure", run_id: 1, pressure_mmhg: 42.6 });
  const done = bridge.process(
    '{"status":"complete","systolic_mmhg":120,"diastolic_mmhg":80,"map_mmhg":93,"pulse_bpm":70,"valid":false,"demo_only":true}',
  )[0];
  assert.equal(done.event.kind, "complete");
  assert.equal(done.event.result.valid, false);
  assert.equal(done.event.result.demoOnly, true);
  assert.equal(bridge.active, false);
});

test("the bridge ignores stale unsolicited JSON and locks after a hardware fault", () => {
  const bridge = readyBridge();
  assert.deepEqual(
    bridge.process('{"status":"measuring","pressure_mmhg":50,"demo_only":true}'),
    [],
  );
  bridge.begin();
  bridge.process("STARTING OSCILLOMETRIC BP DEMO");
  const failed = bridge.process("Inflation timeout.")[0];
  assert.equal(failed.event.kind, "error");
  assert.match(failed.event.message, /Measurement failed/);
  assert.throws(() => bridge.begin(), /not ready/);
});
