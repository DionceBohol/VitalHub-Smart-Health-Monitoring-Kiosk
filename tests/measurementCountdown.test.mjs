import { test } from "node:test";
import assert from "node:assert/strict";
import { waitForMeasurementCountdown } from "../src/app/lib/measurementCountdown.ts";

test("counts 3, 2, 1, 0 and only then permits a fresh sensor request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const ticks = [];
  let readStarted = false;
  const done = waitForMeasurementCountdown(new AbortController().signal, (n) => ticks.push(n)).then(
    () => {
      readStarted = true;
    },
  );
  assert.deepEqual(ticks, [3]);
  t.mock.timers.tick(1000);
  assert.deepEqual(ticks, [3, 2]);
  t.mock.timers.tick(1000);
  assert.deepEqual(ticks, [3, 2, 1]);
  assert.equal(readStarted, false);
  t.mock.timers.tick(1000);
  await done;
  assert.deepEqual(ticks, [3, 2, 1, 0]);
  assert.equal(readStarted, true);
});

test("aborting during countdown stops ticks and never starts a sensor request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  const controller = new AbortController();
  const ticks = [];
  const done = waitForMeasurementCountdown(controller.signal, (n) => ticks.push(n));
  t.mock.timers.tick(1000);
  controller.abort();
  await assert.rejects(done, { name: "AbortError" });
  t.mock.timers.tick(5000);
  assert.deepEqual(ticks, [3, 2]);
});

test("an already aborted request never begins counting", async () => {
  const controller = new AbortController();
  controller.abort();
  const ticks = [];
  await assert.rejects(
    waitForMeasurementCountdown(controller.signal, (n) => ticks.push(n)),
    { name: "AbortError" },
  );
  assert.deepEqual(ticks, []);
});

test("a retry starts a fresh three-second countdown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  for (let i = 0; i < 2; i++) {
    const ticks = [];
    const done = waitForMeasurementCountdown(new AbortController().signal, (n) => ticks.push(n));
    assert.equal(ticks[0], 3);
    t.mock.timers.tick(3000);
    await done;
    assert.equal(ticks.at(-1), 0);
  }
});
