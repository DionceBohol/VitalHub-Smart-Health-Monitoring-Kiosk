import { test } from "node:test";
import assert from "node:assert/strict";
import { measurementCardReading as reading } from "../src/app/lib/measurementCardReading.ts";

test("cards show only completed readings with the matching units", () => {
  const values = { temperature: 36.5, height: 170, weight: 72.4 };
  for (const [key, expected] of [
    ["temperature", "36.5 °C"],
    ["height", "170.0 cm"],
    ["weight", "72.4 kg"],
  ]) {
    assert.equal(reading(key, [key], values, null)?.value, expected);
    assert.equal(reading(key, [], values, null), null);
    assert.equal(reading(key, [key], {}, null), null);
    assert.equal(reading(key, [key], { [key]: NaN }, null), null);
  }
});

test("viewing an unavailable heart rate does not produce a completed reading", () => {
  assert.equal(reading("heartRate", ["heartRate"], {}, null), null);
  assert.equal(reading("heartRate", ["heartRate"], {}, { pulse: null }), null);
});

test("prototype estimates remain explicitly labeled and failed BP is not completed", () => {
  const preview = { systolic: 118, diastolic: 76, pulse: 72, algorithmValid: true };
  assert.deepEqual(reading("bloodPressure", ["bloodPressure"], {}, preview), {
    value: "118/76 mmHg",
    note: "Unvalidated prototype estimate",
  });
  assert.equal(reading("heartRate", ["heartRate"], {}, preview), null);
  assert.equal(
    reading("bloodPressure", ["bloodPressure"], {}, { ...preview, diastolic: null }),
    null,
  );
  assert.equal(
    reading("bloodPressure", ["bloodPressure"], {}, { ...preview, algorithmValid: false }),
    null,
  );
  assert.equal(
    reading("heartRate", ["heartRate"], {}, { ...preview, algorithmValid: false }),
    null,
  );
});

test("finger readings replace BP pulse and require both optical values", () => {
  assert.deepEqual(
    reading("heartRate", ["heartRate"], { heartRate: 78, spo2: 98 }, { pulse: 55 }),
    { value: "78 BPM · 98% SpO₂" },
  );
  assert.equal(reading("heartRate", ["heartRate"], { heartRate: 78 }, { pulse: 55 }), null);
  assert.equal(reading("heartRate", [], { heartRate: 78, spo2: 98 }, null), null);
});
