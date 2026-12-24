// Read-only WebSocket check: does not open USB or send firmware commands.
const WebSocket = require("ws");
const url = process.argv[2] || "ws://127.0.0.1:8081";
let socket;
let finished = false;
let packets = 0;
let countdowns = 0;
let progressEvents = 0;
let samples = 0;
let completions = 0;
let lastKind = "";
const timeout = setTimeout(() => finish(), 45000);

function finish(error) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  if (socket) socket.terminate();
  if (error) console.error(error);
  console.log(
    `Summary: ${packets} packets; ${progressEvents} signal-quality events; ${samples} live pairs; ${countdowns} legacy countdown events; ${completions} legacy completed tests.`,
  );
  if (progressEvents || samples || countdowns || completions)
    console.log(
      "The bridge forwards pulse events. Continuous capture's 10-second timer runs in the web app. If the page still waits, check its WebSocket URL and refresh the app.",
    );
  else
    console.log(
      "No acquisition events received. Compare with journalctl during a fresh finger cycle; check the running service folder/parser. Continuous firmware does not send countdowns.",
    );
  process.exitCode = error ? 1 : 0;
}

console.log(`Listening to ${url} for 45 seconds. No USB connection or commands will be sent.`);
console.log("Keep your finger off until the sensor is ready, then place it for a fresh test.");
try {
  socket = new WebSocket(url, { handshakeTimeout: 5000 });
  socket.on("open", () => console.log("WebSocket connected."));
  socket.on("message", (raw) => {
    let packet;
    try {
      packet = JSON.parse(raw.toString());
    } catch {
      return;
    }
    packets++;
    const kind = packet?.event?.kind;
    if (packets === 1)
      console.log(
        `First packet: protocol=${packet?.protocol_version ?? "missing"}; event=${kind ?? "missing"}; status=${packet?.status ?? "missing"}`,
      );
    if (packet?.protocol_version !== 2) {
      finish(
        "This bridge does not send protocol v2 events. Update the sensor-server files in the running service folder.",
      );
      return;
    }
    if (!kind || kind === "measurement") return;
    if (kind === "pulse_countdown") {
      countdowns++;
      console.log(
        `Finger detected: ${packet.event.remaining_seconds} seconds remaining (test ${packet.event.pulse_id}).`,
      );
    } else if (kind === "pulse_progress") {
      progressEvents++;
      console.log(`Signal stage: ${packet.event.stage} (test ${packet.event.pulse_id}).`);
    } else if (kind === "pulse_sample") {
      samples++;
      console.log("Complete live BPM/SpO2 pair received (values omitted).");
    } else if (kind === "pulse_complete") {
      completions++;
      console.log("Completed BPM/SpO2 pair received (values omitted).");
    } else if (kind !== lastKind) console.log(`Event: ${kind}; status=${packet.status}`);
    lastKind = kind;
  });
  socket.on("error", (error) => finish(`WebSocket error: ${error.message}`));
  socket.on("close", () =>
    finish(finished ? undefined : "WebSocket closed before the diagnostic finished."),
  );
} catch (error) {
  finish(error.message);
}
process.on("SIGINT", () => finish());
