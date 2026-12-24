import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Route/UI wiring checks. These do not connect to or start a physical sensor.
const source = (path) => readFileSync(new URL(`../src/app/${path}`, import.meta.url), "utf8");
const instructions = source("screens/MeasurementInstructions.tsx");
const selection = source("screens/MeasurementSelection.tsx");
const bp = source("screens/BloodPressureMeasurement.tsx");
const prototype = source("components/BloodPressurePrototype.tsx");
const temperature = source("screens/TemperatureMeasurement.tsx");
const pulse = source("screens/BloodPressureHeartRate.tsx");
const body = source("screens/HeightWeightMeasurement.tsx");
const results = source("screens/ResultsSummary.tsx");

test("welcome is simplified and starts the optional measurement chooser", () => {
  assert.match(instructions, /Welcome to VitalHub/);
  assert.match(instructions, /navigate\("\/measurements"\)/);
  assert.match(instructions, /View my history/);
  assert.match(instructions, /Cancel Check-up/);
  assert.doesNotMatch(instructions, /measurement-overview-card/);
  assert.doesNotMatch(instructions, /showProgress/);
});

test("all available measurements can be selected in any order", () => {
  const routes = source("routes.ts");
  for (const path of [
    "/measurements",
    "/blood-pressure",
    "/temperature",
    "/heart-rate",
    "/weight",
    "/height",
  ])
    assert.match(routes, new RegExp(`path: "${path}"`));
  assert.match(routes, /path: "\/height-weight",\s*loader: \(\) => redirect\("\/measurements"\)/);
  for (const key of ["bloodPressure", "temperature", "heartRate", "weight", "height"])
    assert.match(selection, new RegExp(`key: "${key}"`));
  assert.match(selection, /completedMeasurements\(sessionStorage\)/);
  assert.match(selection, /Done/);
  assert.match(selection, /Submit measurements/);
});

test("completed screens return to the chooser rather than force a sequence", () => {
  assert.match(bp, /navigate\("\/measurements"\)/);
  assert.match(
    temperature,
    /markMeasurementComplete\(sessionStorage, "temperature"\);\s*navigate\("\/measurements"\)/,
  );
  assert.match(pulse, /markMeasurementComplete\(sessionStorage, "heartRate"\)/);
  assert.match(pulse, /navigate\("\/measurements"\)/);
  assert.match(
    body,
    /markMeasurementComplete\(sessionStorage, kind\);\s*navigate\("\/measurements"\)/,
  );
  for (const content of [prototype, temperature, pulse, body, results])
    assert.doesNotMatch(content, /showProgress/);
});

test("only selected, recorded values appear in the submitted summary", () => {
  assert.match(
    results,
    /completed\.includes\("temperature"\) && typeof measurements\.temperature === "number"/,
  );
  assert.match(
    results,
    /completed\.includes\("weight"\) && typeof measurements\.weight === "number"/,
  );
  assert.match(
    results,
    /completed\.includes\("height"\) && typeof measurements\.height === "number"/,
  );
  assert.match(results, /completed\.includes\("bloodPressure"\)/);
  assert.doesNotMatch(results, /SpO₂.*Coming soon/);
  assert.match(selection, /hasRecordedMeasurements\(\{\s*\.\.\.recorded,\s*\.\.\.bpUpdate\s*\}\)/);
  assert.match(selection, /await saveMeasurementProgress\(bpUpdate, true\)/);
});

test("BP is submitted as a prototype and kept separate from optical pulse", () => {
  assert.match(
    selection,
    /bpUpdate\.bpPrototype = storedBloodPressure\(readBpPreview\(sessionStorage\)\)/,
  );
  assert.match(selection, /bpUpdate\.bpPrototype = null/);
  assert.match(prototype, /markMeasurementComplete\(sessionStorage, "bloodPressure"\)/);
  assert.doesNotMatch(pulse, /Coming soon|readBpPulse/);
  assert.match(pulse, /saveMeasurementProgress/);
  assert.doesNotMatch(prototype, /unmarkMeasurementComplete\(sessionStorage, "heartRate"\)/);
  assert.doesNotMatch(prototype, /Prototype pulse:/);
  assert.match(results, /note: "Recorded .*Prototype"/);
});
