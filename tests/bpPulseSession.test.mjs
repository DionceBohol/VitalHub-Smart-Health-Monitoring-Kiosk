import { test } from "node:test";
import assert from "node:assert/strict";
import {
  beginBpPulse,
  saveBpPulse,
  readBpPulse,
  clearBpPulse,
} from "../src/app/lib/bpPulseSession.ts";
import { resolveBpUrl } from "../src/app/lib/bpConnection.ts";
const reading = { pulse: 73, valid: false, demoOnly: true, algorithmValid: false };
function storage() {
  const data = new Map([["scannedPatient", JSON.stringify({ patientId: "TEST-A" })]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}
test("current BP pulse survives refresh as a display-only estimate with quality flag", () => {
  const s = storage(),
    token = beginBpPulse(s);
  saveBpPulse(s, token, reading, 1000);
  assert.deepEqual(readBpPulse(s, 2000), { pulse: 73, algorithmValid: false });
  assert.equal(s.getItem("measurements"), null);
});
test("new patient, new attempt, new scan and expired pulse cannot reuse old data", () => {
  const s = storage(),
    token = beginBpPulse(s);
  saveBpPulse(s, token, reading, 1000);
  assert.equal(readBpPulse(s, 1000 + 7200001), null);
  s.setItem("scannedPatient", JSON.stringify({ patientId: "TEST-B" }));
  assert.equal(readBpPulse(s, 2000), null);
  beginBpPulse(s);
  saveBpPulse(s, token, reading, 2000); // Late result from patient A.
  assert.equal(readBpPulse(s, 2000), null);
  const next = beginBpPulse(s);
  saveBpPulse(s, next, reading, 2000);
  clearBpPulse(s); // Also used for another scan by the SAME patient.
  assert.equal(readBpPulse(s, 2000), null);
});
test("missing, malformed and invalid pulse are not invented or displayed as zero", () => {
  const s = storage();
  for (const pulse of [0, -1, Infinity, NaN]) {
    saveBpPulse(s, beginBpPulse(s), { ...reading, pulse }, 1000);
    assert.equal(readBpPulse(s, 1000), null);
  }
  saveBpPulse(s, beginBpPulse(s), { ...reading, pulse: null }, 1000);
  assert.equal(readBpPulse(s, 1000).pulse, null);
  s.setItem("bpPulsePreview", "{bad");
  assert.equal(readBpPulse(s), null);
});
test("BP follows Pi sensor host on its separate port, while explicit override wins", () => {
  assert.equal(
    resolveBpUrl(undefined, "ws://127.0.0.1:8081", "192.168.1.20"),
    "ws://127.0.0.1:8082/",
  );
  assert.equal(resolveBpUrl("", "ws://192.168.1.42:8081", "localhost"), "ws://192.168.1.42:8082/");
  assert.equal(resolveBpUrl("ws://bp-host:8082", "ws://pi:8081", "laptop"), "ws://bp-host:8082");
  assert.equal(resolveBpUrl(undefined, undefined, "laptop"), "ws://laptop:8082");
});
