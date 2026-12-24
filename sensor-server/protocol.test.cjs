const { test } = require("node:test");
const assert = require("node:assert/strict");
const { SensorProtocol } = require("./protocol.cjs");

test("snapshot explicitly identifies cache and does not advance sequence", () => {
  const p = new SensorProtocol();
  p.process("Weight : 64 kg");
  const a = p.snapshot(),
    b = p.snapshot();
  assert.equal(a.event.kind, "snapshot");
  assert.equal(a.sequence, b.sequence);
  assert.equal(a.weight_kg, 64);
  assert.equal(a.protocol_version, 2);
});
test("countdown is forwarded only during pulse acquisition", () => {
  const p = new SensorProtocol();
  assert.deepEqual(p.process("Time remaining: 15 seconds"), []);
  p.process("HEART RATE + SPO2 TEST");
  assert.equal(p.process("Finger detected.")[0].event.kind, "finger_detected");
  assert.equal(p.process("Time remaining: 15 seconds")[0].event.remaining_seconds, 15);
  assert.deepEqual(p.process("Time remaining: 99 seconds"), []);
});
test("first text frame after blocking finger test is not considered fresh", () => {
  const p = new SensorProtocol();
  p.process("Finger detected.");
  p.process('{"status":"success","heart_rate_bpm":72,"spo2_percent":98}');
  p.process("VITAL-HUB SENSOR DATA");
  assert.deepEqual(p.process("Temperature : 36.5 C"), []);
  p.process("VITAL-HUB SENSOR DATA");
  assert.equal(p.process("Temperature : 36.5 C")[0].event.value, 36.5);
});
test("repeated pulse text, diagnostics, malformed JSON never produce a result", () => {
  const p = new SensorProtocol();
  for (const line of [
    "Heart Rate : 72 BPM",
    "SpO2 : 99 %",
    "Valid BPM readings : 20",
    "Temperature offset: 1",
    "{bad",
    "null",
  ]) {
    assert.deepEqual(p.process(line), []);
  }
});
test("incomplete pulse clears results and emits a failure", () => {
  const p = new SensorProtocol();
  p.process("Finger detected.");
  assert.equal(p.process('{"status":"success","heart_rate_bpm":72}')[0].event.kind, "pulse_failed");
  assert.equal(p.snapshot().heart_rate_bpm, null);
  assert.equal(p.snapshot().spo2_percent, null);
});
test("JSON scalar aliases work without fabricating missing fields", () => {
  const p = new SensorProtocol();
  const events = p.process('{"skin_temp_c":36.8}');
  assert.equal(events.length, 1);
  assert.equal(events[0].event.sensor, "temperature");
  assert.equal(p.snapshot().height_cm, null);
});
test("disconnect clears cached values and test state", () => {
  const p = new SensorProtocol();
  p.process("Height : 170 cm");
  p.process("Finger detected.");
  const packet = p.connectionError();
  assert.equal(packet.height_cm, null);
  assert.equal(packet.status, "disconnected");
  assert.equal(p.activePulse, false);
});
