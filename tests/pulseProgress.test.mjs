import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SensorService } from "../src/app/lib/sensorService.ts";

const require = createRequire(import.meta.url);
const { SensorProtocol } = require("../sensor-server/protocol.cjs");
const code = buildSync({
  entryPoints: ["src/app/components/PulseMeasurementProgress.tsx"],
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  packages: "external",
}).outputFiles[0].text;
const module = { exports: {} };
new Function("require", "module", "exports", code)(require, module, module.exports);
const Progress = module.exports.default;
const render = (progress) => renderToStaticMarkup(createElement(Progress, { progress }));

test("firmware reports keep detection visible and supply the exact displayed countdown", async () => {
  const bridge = new SensorProtocol(),
    states = [];
  const socket = { close() {} };
  const service = new SensorService("ws://test:8081", () => socket);
  const promise = service.takePulseMeasurement(new AbortController().signal, (p) => states.push(p));
  const send = (packet) => socket.onmessage?.({ data: JSON.stringify(packet) });
  const report = (lines) =>
    ["---------- VITAL-HUB ----------", ...lines, "-------------------------------"].forEach(
      (line) => bridge.process(line).forEach(send),
    );
  send(bridge.snapshot());
  report(["Status       : Place finger to start"]);
  assert.doesNotMatch(render(states.at(-1)), /Finger detected/);
  for (const seconds of [10, 9, 4, 0]) {
    report([`Measuring    : ${seconds} s remaining`, "Keep your finger still"]);
    const html = render(states.at(-1));
    assert.match(html, /Finger detected/);
    assert.ok(html.includes(`aria-label="${seconds} seconds remaining"`));
  }
  report(["Status       : Measurement complete", "Heart rate   : 78 BPM", "Oxygen (SpO2): 98 %"]);
  assert.equal((await promise).heartRate, 78);
});
test("waiting and removal states do not claim detection or show a fake countdown", () => {
  for (const state of [
    "pending",
    "waiting",
    "remove_finger",
    "sensor_waiting",
    "error",
    "unavailable",
  ]) {
    const html = render({ state, remainingSeconds: null });
    assert.doesNotMatch(html, /Finger detected|seconds remaining/);
  }
});

test("continuous acquisition shows quality guidance without countdowns", () => {
  for (const [state, text] of [
    ["stabilizing", /stabilizing/],
    ["collecting", /pulse waveform/],
    ["adjust_finger", /Adjust your fingertip/],
    ["low_quality", /not clear yet/],
  ]) {
    const html = render({ state, remainingSeconds: null });
    assert.match(html, /Finger detected/);
    assert.match(html, text);
    assert.doesNotMatch(html, /seconds remaining|countdown/);
  }
});

test("capture countdown is labeled separately from the firmware measurement timer", () => {
  const html = render({ state: "capturing", remainingSeconds: 7, totalSeconds: 10 });
  assert.match(html, /7 seconds remaining/);
  assert.match(html, /Capture time remaining/);
  assert.match(html, /Keep still until the countdown ends/);
});
