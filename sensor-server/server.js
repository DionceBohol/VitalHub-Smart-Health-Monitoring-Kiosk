// Based on the supplied server.js. Copy this entire folder to the Pi.
const { SerialPort } = require("serialport");
const { ReadlineParser } = require("@serialport/parser-readline");
const { WebSocketServer, WebSocket } = require("ws");
const { SensorProtocol } = require("./protocol.cjs");

const SERIAL_PORT = process.env.VITALHUB_ESP32_SERIAL_PORT || "/dev/ttyUSB0";
const SERIAL_BAUD = Number(process.env.VITALHUB_ESP32_BAUD_RATE || 115200);
// NETWORK CHANGE: keep port 8081. The 0.0.0.0 listener below supports Wi-Fi
// and Ethernet without an IP edit. Remote browsers use the Pi's current IP
// in VITE_SENSOR_WS_URL (.env.local); a browser on this Pi uses 127.0.0.1.
const WEBSOCKET_PORT = Number(process.env.VITALHUB_WS_PORT || 8081);
const protocol = new SensorProtocol();
const serial = new SerialPort({ path: SERIAL_PORT, baudRate: SERIAL_BAUD, autoOpen: true });
const parser = serial.pipe(new ReadlineParser({ delimiter: "\n" }));
const wss = new WebSocketServer({
  port: WEBSOCKET_PORT,
  host: process.env.VITALHUB_WS_HOST || "0.0.0.0",
});

function broadcast(packet) {
  const message = JSON.stringify(packet);
  for (const client of wss.clients) if (client.readyState === WebSocket.OPEN) client.send(message);
}

console.log(
  `VitalHub sensor bridge v2: ${SERIAL_PORT} @ ${SERIAL_BAUD}; WebSocket port ${WEBSOCKET_PORT}`,
);
wss.on("connection", (socket) => {
  // Cache is for status/display only; never mark it as a new measurement.
  socket.send(JSON.stringify(protocol.snapshot()));
  socket.on("error", (error) => console.error("WebSocket client:", error.message));
});
parser.on("data", (line) => {
  if (process.env.VITALHUB_SERIAL_DEBUG === "1") console.log("[ESP32]", line.trim());
  for (const packet of protocol.process(line)) broadcast(packet);
});
serial.on("open", () => console.log("ESP32 connected; waiting for serial readings."));
serial.on("error", (error) => {
  console.error("ESP32 serial error:", error.message);
  broadcast(protocol.connectionError());
});
serial.on("close", () => broadcast(protocol.connectionError()));
wss.on("error", (error) => console.error("WebSocket server error:", error.message));
process.on("SIGINT", () => {
  for (const client of wss.clients) client.close();
  wss.close();
  if (serial.isOpen) serial.close(() => process.exit(0));
  else process.exit(0);
});
