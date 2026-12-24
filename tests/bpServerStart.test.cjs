const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const { BpProtocol } = require("../bp-server/protocol.cjs");

// Exercise the actual bridge with simulated serial I/O and time; no hardware.
function setup() {
  const timers = new Set(),
    writes = [],
    packets = [],
    logs = [];
  let now = 0;
  let serial, wss;
  const parser = new EventEmitter();
  class Serial extends EventEmitter {
    constructor() {
      super();
      serial = this;
    }
    pipe() {
      return parser;
    }
    write(command, callback) {
      writes.push(command);
      callback();
    }
    drain(callback) {
      callback();
    }
  }
  class Server extends EventEmitter {
    constructor() {
      super();
      this.clients = new Set();
      wss = this;
    }
  }
  const modules = {
    serialport: { SerialPort: Serial },
    "@serialport/parser-readline": { ReadlineParser: class {} },
    ws: { WebSocketServer: Server, WebSocket: { OPEN: 1 } },
    "node:readline": { createInterface: () => new EventEmitter() },
    "./protocol.cjs": { BpProtocol },
  };
  vm.runInNewContext(readFileSync(require.resolve("../bp-server/server.cjs"), "utf8"), {
    require: (name) => {
      assert.ok(modules[name], name);
      return modules[name];
    },
    process: { env: { VITALHUB_BP_SERIAL_PORT: "fake" }, on() {} },
    console: {
      log: (...args) => logs.push(args.join(" ")),
      error: (...args) => logs.push(args.join(" ")),
    },
    URL,
    Date: { now: () => now },
    setTimeout(callback, ms) {
      const timer = { callback, ms, due: now + ms };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      timers.delete(timer);
    },
  });
  serial.emit("open");
  const feed = (data) =>
    parser.emit("data", typeof data === "string" ? data : JSON.stringify(data));
  feed("VITAL-HUB BP V8.2.4 QUALITY READY");
  const client = new EventEmitter();
  client.readyState = 1;
  client.send = (raw) => packets.push(JSON.parse(raw));
  wss.clients.add(client);
  wss.emit("connection", client);
  const start = () => client.emit("message", JSON.stringify({ type: "start_bp_prototype" }));
  const expire = (ms) => {
    const timer = [...timers].find((timer) => timer.ms === ms);
    assert.ok(timer, `expected ${ms}ms timer`);
    timers.delete(timer);
    timer.callback();
  };
  const tick = (ms) => {
    const end = now + ms;
    let next;
    while ((next = [...timers].filter((t) => t.due <= end).sort((a, b) => a.due - b.due)[0])) {
      now = next.due;
      timers.delete(next);
      next.callback();
    }
    now = end;
  };
  return { feed, start, expire, tick, writes, packets, logs, timers };
}

test("no ESP32 acknowledgment produces a specific error, never an automatic resend", () => {
  const f = setup();
  f.start();
  assert.deepEqual(f.writes, ["bp\n"]);
  assert.equal(
    [...f.timers].some((t) => t.ms === 1500),
    false,
  ); // No delayed help during a run.
  f.expire(30_000);
  assert.match(f.packets.at(-1).event.message, /did not confirm/);
  assert.equal(f.packets.at(-1).ready, false);
  f.start();
  assert.deepEqual(f.writes, ["bp\n"]);
  assert.equal(f.timers.size, 0);
});

test("JSON start acknowledgment cancels start deadline; redo waits for release", () => {
  const f = setup();
  for (let run = 1; run <= 2; run++) {
    f.start();
    f.feed({ status: "measuring", stage: "inflating", pressure_mmhg: 10, prototype: true });
    assert.equal(
      [...f.timers].some((t) => t.ms === 30_000),
      false,
    );
    f.feed({
      status: "complete",
      prototype: true,
      clinical_validated: false,
      measurement_valid: true,
      systolic_mmhg: 124.4,
      diastolic_mmhg: 78.5,
      map_mmhg: 107.5,
      pulse_bpm: 95,
      released: false,
      ready_for_start: false,
    });
    f.start(); // Double tap while releasing must not write another command.
    assert.equal(f.writes.length, run);
    f.feed({
      event: "cuff_release",
      prototype: true,
      released: true,
      ready_for_start: true,
      pressure_mmhg: 0.94,
    });
    assert.equal(f.packets.at(-1).event.kind, "complete");
    assert.equal(f.packets.at(-1).ready, true);
    assert.equal(f.timers.size, 0);
  }
  assert.ok(f.logs.some((line) => /firmware start acknowledged/.test(line)));
});

const timeoutFrame = { status: "error", reason: "deflation_timeout", prototype: true };
const releasedFrame = {
  event: "cuff_release",
  prototype: true,
  released: true,
  ready_for_start: true,
  pressure_mmhg: 1.55,
  reason: "deflation_timeout",
  measurement_valid: false,
};
test("deflation abort waits for logged 20-second release and writes only on a manual redo", () => {
  const f = setup();
  f.start();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed("ERROR: Deflation timeout.");
  f.feed(timeoutFrame);
  f.tick(10_000);
  f.feed({ ...releasedFrame, released: false, ready_for_start: false, pressure_mmhg: 4.26 });
  f.start();
  assert.equal(f.writes.length, 1);
  f.tick(10_000);
  f.feed(releasedFrame);
  assert.equal(f.packets.at(-1).event.kind, "retry_ready");
  assert.equal(f.packets.at(-1).ready, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.writes.length, 1);
  f.start();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.tick(15_000); // Old release deadline cannot interrupt the new run.
  assert.equal(f.writes.length, 2);
  assert.equal(f.packets.at(-1).active, true);
});

test("repeated deflation/release errors do not extend the 30-second deadline", () => {
  const f = setup();
  f.start();
  f.feed("VITAL-HUB BP MEASUREMENT");
  f.feed(timeoutFrame);
  f.tick(20_000);
  f.feed("ERROR: Deflation timeout.");
  f.feed({ ...releasedFrame, released: false, ready_for_start: false });
  f.tick(10_000);
  assert.match(f.packets.at(-1).event.message, /confirmation timed out/);
  f.feed(releasedFrame);
  f.start();
  assert.equal(f.writes.length, 1);
  assert.equal(f.packets.at(-1).ready, false);
});
