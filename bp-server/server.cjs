// BP prototype bridge: the kiosk Start button or local terminal starts a run.
const { SerialPort } = require("serialport");
const { ReadlineParser } = require("@serialport/parser-readline");
const { WebSocketServer, WebSocket } = require("ws");
const readline = require("node:readline");
const { BpProtocol } = require("./protocol.cjs");

const portPath = process.env.VITALHUB_BP_SERIAL_PORT;
if (!portPath) {
  console.error(
    "Set VITALHUB_BP_SERIAL_PORT to the BP ESP32's serial port (Linux: /dev/serial/by-id/...; Windows: COM5). Run npm run ports to list ports. No port is selected automatically.",
  );
  process.exit(1);
}
const protocol = new BpProtocol();
const serial = new SerialPort({ path: portPath, baudRate: 115200 });
// NETWORK CHANGE: configure this in start-bp-service.cmd, not here.
// 0.0.0.0 listens on Wi-Fi and Ethernet; 127.0.0.1 permits laptop-local access only.
const host = process.env.VITALHUB_BP_WS_HOST || "127.0.0.1";
// Extra origins come from the launcher. Private IPv4 HTTP origins on :5173
// also pass isKioskOrigin below, so their IP changes do not require editing.
const origins = new Set(
  (process.env.VITALHUB_BP_ALLOWED_ORIGINS || "http://localhost:5173,http://172.16.64.9:5173")
    .split(",")
    .map((s) => s.trim()),
);
const isPrivateIpv4 = (hostname) =>
  /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[0-1])\.)/.test(hostname);
const isKioskOrigin = (origin) => {
  if (origins.has(origin)) return true;
  try {
    const url = new URL(origin);
    // Vite's kiosk runs on the local network.  Permit its standard development
    // origin even when DHCP changes the laptop's private IP address.
    return (
      url.protocol === "http:" &&
      url.port === "5173" &&
      (url.hostname === "localhost" || isPrivateIpv4(url.hostname))
    );
  } catch {
    return false;
  }
};
const wss = new WebSocketServer({
  host,
  port: 8082,
  maxPayload: 1024,
  verifyClient: ({ origin }) => isKioskOrigin(origin),
});
let runTimeout;
let startTimeout;
let releaseDeadline;
let helloTimer;
const broadcast = (packet) => {
  for (const client of wss.clients)
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(packet));
};
const fail = (message) => {
  clearTimeout(runTimeout);
  clearTimeout(startTimeout);
  console.error(message);
  broadcast(protocol.fail(message));
};
const startRun = () => {
  const packet = protocol.begin();
  clearTimeout(helloTimer);
  releaseDeadline = undefined;
  broadcast(packet);
  console.log(
    "Starting BP prototype run from the kiosk. Browser disconnect, Ctrl+C and timeout do NOT stop the physical pump. Firmware controls the cycle.",
  );
  // V7 permits 25s inflation + 55s deflation, plus autozero and analysis.
  runTimeout = setTimeout(
    () =>
      fail(
        "BP result timed out. Hardware state is unknown. Check the setup, reset the board and restart this service; no automatic retry was sent.",
      ),
    120_000,
  );
  const runId = protocol.runId;
  startTimeout = setTimeout(() => {
    if (protocol.active && !protocol.started && protocol.runId === runId)
      fail(
        "The BP ESP32 did not confirm that measurement started within 30 seconds. No start command was resent. Hardware state is unknown; check the BP service log and serial connection before restarting.",
      );
  }, 30_000);
  serial.write("bp\n", (error) => {
    if (error) {
      fail("Could not send the start command. Check the board locally before restarting.");
      return;
    }
    serial.drain((error) => {
      if (error) {
        fail(
          "Could not drain the BP start command to the serial port. Check the board locally before restarting.",
        );
        return;
      }
      console.log(
        `BP run ${runId}: bp command transmitted; awaiting firmware start acknowledgment.`,
      );
    });
  });
};
serial.on("open", () => {
  protocol.connected = true;
  console.log(`BP serial port open: ${portPath}. Identifying firmware…`);
  // A read-only menu request; never start a pump on connection or reconnect.
  helloTimer = setTimeout(
    () =>
      serial.write("help\n", (error) => {
        if (error) fail(error.message);
      }),
    1500,
  );
});
serial.pipe(new ReadlineParser({ delimiter: "\n" })).on("data", (line) => {
  if (process.env.VITALHUB_BP_DEBUG === "1") console.log("[BP ESP32]", line.trim());
  if (/Unknown command|BP busy or stop pending/i.test(line))
    console.error("BP firmware command response:", line.trim());
  for (const packet of protocol.process(line)) {
    if (packet.event.kind === "ready")
      console.log(
        "BP firmware identified. Connect the web prototype monitor before starting a bench run.",
      );
    if (["started", "complete", "error"].includes(packet.event.kind)) clearTimeout(startTimeout);
    if (packet.event.kind === "started")
      console.log(`BP run ${packet.event.run_id}: firmware start acknowledged.`);
    if (["complete", "error"].includes(packet.event.kind)) clearTimeout(runTimeout);
    if (packet.event.kind === "complete")
      console.log(
        `BP run ${packet.event.run_id}: result and cuff release confirmed; ready for another requested run.`,
      );
    if (packet.event.kind === "error" && packet.event.awaiting_release) {
      // Deflation aborts can take two firmware release checks (about 20s).
      // This is a release-only wait, not an extension of inflation/measurement.
      releaseDeadline ??=
        Date.now() + (packet.event.reason === "deflation_timeout" ? 30_000 : 15_000);
      runTimeout = setTimeout(
        () =>
          fail(
            "BP prototype stopped: Cuff release confirmation timed out. Check the BP hardware locally before restarting the service.",
          ),
        Math.max(0, releaseDeadline - Date.now()),
      );
    }
    if (packet.event.kind === "retry_ready") {
      clearTimeout(runTimeout);
      console.log("Cuff release confirmed. Ready for a new manually requested BP measurement.");
    }
    if (packet.event.kind === "error") console.error(packet.event.message);
    if (packet.event.reason)
      console.error(
        "BP firmware failure:",
        packet.event.reason,
        JSON.stringify(packet.event.diagnostics),
      );
    broadcast(packet);
  }
});
serial.on("error", (error) => {
  protocol.connected = false;
  clearTimeout(helloTimer);
  console.error(error.message);
  fail(
    "BP USB connection unavailable. Check the serial port, permissions and other serial programs.",
  );
});
serial.on("close", () => {
  protocol.connected = false;
  clearTimeout(helloTimer);
  fail("BP USB disconnected. Hardware state is unknown; check the bench setup locally.");
});
wss.on("connection", (client) => {
  client.send(JSON.stringify(protocol.snapshot()));
  // Origin verification above permits only the configured kiosk. This action
  // starts the supplied firmware's prototype cycle; it never invents a result.
  client.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      client.close(1008, "Invalid request");
      return;
    }
    if (message?.type !== "start_bp_prototype") {
      client.close(1008, "Unsupported request");
      return;
    }
    try {
      startRun();
    } catch (error) {
      client.send(JSON.stringify(protocol.problem(error.message)));
    }
  });
  client.on("error", (error) => console.error("Monitor connection:", error.message));
});
wss.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
terminal.on("line", (input) => {
  if (input.trim() !== "bench bp") {
    console.log(
      "The kiosk Start button initiates a prototype run. 'bench bp' is retained only for local testing.",
    );
    return;
  }
  if (!wss.clients.size) {
    console.error("Open the kiosk BP page first so results can be displayed.");
    return;
  }
  try {
    startRun();
  } catch (error) {
    console.error(error.message);
  }
});
process.on("SIGINT", () => {
  if (protocol.active)
    console.error(
      "WARNING: closing this bridge does not stop the physical BP cycle. Check the bench setup locally.",
    );
  clearTimeout(runTimeout);
  clearTimeout(startTimeout);
  clearTimeout(helloTimer);
  terminal.close();
  for (const client of wss.clients) client.close();
  wss.close();
  if (serial.isOpen) serial.close(() => process.exit(0));
  else process.exit(0);
});
console.log(
  `BP prototype service: ws://${host}:8082 (allowed origins: ${[...origins].join(", ")})`,
);
console.log(
  "BENCH ONLY — NOT FOR USE ON PEOPLE. Closing the browser or service is not a physical emergency stop.",
);
console.log("Use the kiosk Start Measurement button. No automatic retries are sent after a fault.");
