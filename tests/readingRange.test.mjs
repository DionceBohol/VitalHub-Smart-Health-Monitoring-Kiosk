import { test } from "node:test";
import assert from "node:assert/strict";
import { readingRange, bloodPressureRange } from "../src/app/lib/readingRange.ts";
import { healthComments } from "../src/app/lib/healthComments.ts";

test("reference boundaries are inclusive; low and high readings are red", () => {
  for (const [kind, low, high, below, above] of [
    ["temperature", 35.4, 37.4, 35.3, 37.5],
    ["heartRate", 60, 100, 59, 101],
    ["spo2", 95, 100, 94, 101],
  ]) {
    for (const value of [low, high])
      assert.equal(readingRange(kind, value).className, "text-emerald-600");
    for (const value of [below, above])
      assert.equal(readingRange(kind, value).className, "text-red-700");
    for (const value of [null, undefined, NaN, Infinity])
      assert.deepEqual(readingRange(kind, value), { className: "text-slate-500", label: "" });
  }
});

test("BP reference colors handle low, upper boundaries, decimals and missing readings independently", () => {
  for (const [kind, green, red] of [
    ["systolic", [90, 118, 119.9], [89.9, 120, 129, 135.2]],
    ["diastolic", [60, 76, 78.9, 79.9], [59.9, 80, 88.1]],
  ]) {
    for (const value of green)
      assert.equal(bloodPressureRange(kind, value).className, "text-emerald-600");
    for (const value of red)
      assert.equal(bloodPressureRange(kind, value).className, "text-red-700");
    for (const value of [null, undefined, NaN, Infinity, 0, -1])
      assert.equal(bloodPressureRange(kind, value).className, "text-slate-500");
  }
});

test("temperature result colors agree with the existing summary interpretation", () => {
  for (const value of [34.3, 35, 35.3, 35.4, 36, 36.1, 36.5, 37.2, 37.3, 37.4, 37.5, 37.9, 38]) {
    const comment = healthComments({ temperature: value }, ["temperature"], 22, null).find(
      (c) => c.key === "temperature",
    );
    assert.equal(
      readingRange("temperature", value).className === "text-emerald-600",
      comment.tone === "normal",
    );
  }
});
