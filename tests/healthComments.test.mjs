import { test } from "node:test";
import assert from "node:assert/strict";
import { healthComments } from "../src/app/lib/healthComments.ts";

const comment = (key, readings, completed, age = 22, bp = null) =>
  healthComments(readings, completed, age, bp).find((c) => c.key === key);

test("missing or skipped measurements never receive a normal classification", () => {
  assert.ok(healthComments({}, [], 22, null).every((c) => c.tone === "neutral"));
  assert.equal(comment("temperature", { temperature: 36.5 }, []).status, "Not measured");
  assert.equal(comment("bmi", { height: 170, weight: 60 }, ["weight"]).status, "Not available");
  for (const weight of [0, -1, NaN, Infinity])
    assert.equal(comment("bmi", { height: 170, weight }, ["height", "weight"]).tone, "neutral");
});

test("adult BMI categories use unrounded values at each boundary", () => {
  for (const [bmi, label] of [
    [18.49, "Underweight"],
    [18.5, "Healthy weight"],
    [24.99, "Healthy weight"],
    [25, "Overweight"],
    [29.99, "Overweight"],
    [30, "Obesity"],
  ]) {
    assert.ok(
      comment("bmi", { height: 100, weight: bmi }, ["height", "weight"]).status.includes(label),
    );
  }
});

test("BMI for teens or unknown age is left for clinic interpretation", () => {
  for (const age of [null, 19, 12]) {
    const result = comment("bmi", { height: 170, weight: 60 }, ["height", "weight"], age);
    assert.equal(result.tone, "neutral");
    assert.match(result.status, /Clinic review/);
  }
  assert.equal(
    comment("bmi", { height: 170, weight: 60 }, ["height", "weight"], 20).tone,
    "normal",
  );
});

test("temperature comments distinguish low, usual, raised and fever readings", () => {
  assert.equal(
    healthComments({ temperature: 34.3 }, ["temperature"], 22, null)[0].key,
    "temperature",
  );
  for (const [temperature, status, tone] of [
    [34.3, "Very low", "urgent"],
    [35.3, "Low reading", "review"],
    [35.4, "Within forehead", "normal"],
    [36.1, "Within forehead", "normal"],
    [37.3, "Within forehead", "normal"],
    [37.4, "Within forehead", "normal"],
    [37.5, "Above usual", "review"],
    [37.9, "Above usual", "review"],
    [38, "High reading", "review"],
  ]) {
    const result = comment("temperature", { temperature }, ["temperature"]);
    assert.ok(result.status.startsWith(status));
    assert.equal(result.tone, tone);
  }
});

test("adult BP comments use the higher category and unrounded boundaries", () => {
  for (const [systolic, diastolic, status] of [
    [90, 60, "Normal range"],
    [119.9, 79.9, "Normal range"],
    [120, 79, "Elevated range"],
    [129.9, 79.9, "Elevated range"],
    [130, 79, "Stage 1 hypertension range"],
    [118, 80, "Stage 1 hypertension range"],
    [139.9, 89.9, "Stage 1 hypertension range"],
    [140, 75, "Stage 2 hypertension range"],
    [118, 90, "Stage 2 hypertension range"],
    [180, 120, "Stage 2 hypertension range"],
    [180.1, 80, "Severely high reading · Check now"],
    [150, 120.1, "Severely high reading · Check now"],
    [89.9, 65, "Low reading · Recheck"],
    [110, 59.9, "Low reading · Recheck"],
  ]) {
    const result = comment("bloodPressure", {}, ["bloodPressure"], 22, {
      systolic,
      diastolic,
      algorithmValid: true,
    });
    assert.equal(result.status, status, `${systolic}/${diastolic}`);
    assert.match(result.message, /not a diagnosis.*validated/);
    assert.equal(
      result.tone,
      status.startsWith("Severely") ? "urgent" : status === "Normal range" ? "normal" : "review",
    );
  }
});

test("missing, partial, failed and inconsistent BP pairs cannot produce a category", () => {
  for (const bp of [
    null,
    { systolic: 120 },
    { systolic: 118, diastolic: null },
    { systolic: NaN, diastolic: 80 },
    { systolic: Infinity, diastolic: 80 },
    { systolic: 0, diastolic: 80 },
    { systolic: 80, diastolic: 90 },
    { systolic: 80, diastolic: 80 },
    { systolic: 118, diastolic: 78, algorithmValid: false },
  ]) {
    assert.equal(
      comment("bloodPressure", {}, ["bloodPressure"], 22, bp).status,
      "No usable estimate",
    );
  }
  assert.equal(
    comment("bloodPressure", {}, [], 22, { systolic: 118, diastolic: 78 }).status,
    "Not measured",
  );
});

test("BP comment uses the same source priority as the final reading card, without mixing pairs", () => {
  const preview = { systolic: 118, diastolic: 78, algorithmValid: true };
  assert.equal(
    comment(
      "bloodPressure",
      { bpPrototype: { systolic: 145, diastolic: 85, algorithmValid: true } },
      ["bloodPressure"],
      22,
      preview,
    ).status,
    "Stage 2 hypertension range",
  );
  assert.equal(
    comment(
      "bloodPressure",
      { bpPrototype: { systolic: 145, diastolic: null } },
      ["bloodPressure"],
      22,
      preview,
    ).status,
    "No usable estimate",
  );
  assert.equal(
    comment("bloodPressure", { systolic: 125, diastolic: 75 }, ["bloodPressure"]).status,
    "Elevated range",
  );
});

test("adult categories are not applied to children or unknown age", () => {
  for (const age of [null, NaN, 12, 17]) {
    assert.equal(
      comment("bloodPressure", { systolic: 135, diastolic: 85 }, ["bloodPressure"], age).status,
      "Clinic review needed",
    );
  }
  assert.equal(
    comment("bloodPressure", { systolic: 135, diastolic: 85 }, ["bloodPressure"], 18).status,
    "Stage 1 hypertension range",
  );
});

test("severely high BP is prioritized with symptom-based emergency guidance", () => {
  const comments = healthComments(
    { systolic: 190, diastolic: 100, temperature: 36.5 },
    ["bloodPressure", "temperature"],
    22,
    null,
  );
  assert.equal(comments[0].key, "bloodPressure");
  assert.equal(comments[0].tone, "urgent");
  assert.match(comments[0].message, /chest pain.*emergency help/);
  const mixed = comment("bloodPressure", { systolic: 145, diastolic: 55 }, ["bloodPressure"]);
  assert.equal(mixed.status, "Stage 2 hypertension range");
  assert.match(mixed.message, /also low/);
});
