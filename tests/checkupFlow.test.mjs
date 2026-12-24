import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearCheckupFlow,
  completedMeasurements,
  markMeasurementComplete,
  unmarkMeasurementComplete,
} from "../src/app/lib/checkupFlow.ts";

function storage(patientId = "PATIENT-A") {
  const data = new Map([["scannedPatient", JSON.stringify({ patientId: patientId })]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

test("measurement completion markers are unique and belong only to the scanned patient", () => {
  const s = storage();
  markMeasurementComplete(s, "temperature");
  markMeasurementComplete(s, "temperature");
  markMeasurementComplete(s, "height");
  assert.deepEqual(completedMeasurements(s), ["temperature", "height"]);
  unmarkMeasurementComplete(s, "temperature");
  assert.deepEqual(completedMeasurements(s), ["height"]);
  s.setItem("scannedPatient", JSON.stringify({ patientId: "PATIENT-B" }));
  assert.deepEqual(completedMeasurements(s), []);
  clearCheckupFlow(s);
  assert.deepEqual(completedMeasurements(s), []);
});
