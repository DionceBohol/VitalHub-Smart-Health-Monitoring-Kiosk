# VitalHub WebSocket bridge v2

This is an updated copy of the supplied Pi `server.js`. It uses the same USB port, baud rate, WebSocket port and `sensor_update` reading fields. It adds explicit fresh-reading and pulse events, rather than treating cached values as new measurements. No firmware command is sent; finger tests still start automatically on the ESP32.

## Install on the Raspberry Pi

1. Back up your existing `~/vitalhub/sensor-server` folder before replacing files.
2. Copy **server.js, protocol.cjs and package.json** from this folder into that Pi folder. Copy all three; server.js now loads protocol.cjs.
3. Stop the old Node process with Ctrl+C in its terminal. Also stop the Python hardware service and close Minicom/Arduino Serial Monitor. Only one program should own `/dev/ttyUSB0`.
4. On the Pi, run:

```bash
cd ~/vitalhub/sensor-server
npm install
node server.js
```

Startup must say `VitalHub sensor bridge v2`. USB defaults to `/dev/ttyUSB0` at 115200, WebSocket to port 8081. Override with `VITALHUB_ESP32_SERIAL_PORT`, `VITALHUB_ESP32_BAUD_RATE`, or `VITALHUB_WS_PORT` if necessary. Keep the scale empty during ESP32 startup/tare. Restart the Node service if the serial device disconnects.

## Frontend

In the existing `.env.local`, preserve your Supabase settings and set:

```env
VITE_SENSOR_WS_URL=ws://127.0.0.1:8081
```

That address is correct when **the browser is running on the Pi**, even when Vite is hosted on the laptop. For a browser on the laptop, use `ws://<current-pi-ip>:8081`. Restart Vite after environment changes:

```bash
npm run dev -- --host
```

If serving a built app, run `npm run build` and deploy the new dist folder instead. HTTPS pages require a secure `wss://` bridge/proxy; do not disable browser protections to allow insecure WebSockets.

With this variable set, temperature, height, weight, BPM and SpO2 use WebSocket only. There is no silent HTTP fallback. Leave the variable unset only when deliberately switching back to the older Python service. Do not run both bridges against the same USB device.

## What stays the same

- Three-second preparation circles for temperature, height and weight, followed by fresh sensor readings.
- Finger-detected indicator. Continuous firmware shows signal-quality stages followed by a 10-second browser capture window; older firmware still shows its actual countdown.
- Results, redo, Supabase saving and history use the existing measurement interfaces.
- Blood pressure uses its separate ESP32 and BP bridge; its pulse estimate is not used as the heart-rate reading.

## Freshness contract

Every packet has `protocol_version: 2`, a `stream_id`, monotonically increasing `sequence`, and an `event`. The connection snapshot is never accepted as a new result. A scalar result requires an event specifically identifying that sensor. The current firmware uses bounded `---------- VITAL-HUB ----------` reports. Continuous pulse capture requires a `No finger detected` report followed by a new finger cycle and a `Live measurement` report containing both numeric `Heart rate` and `Oxygen (SpO2)` values. Qualified pairs are streamed as pulse_sample events within the same pulse_id. The browser starts a 10-second capture window on the first pair and freezes the latest fresh pair at completion. A new subscription ignores an ongoing cycle, so repeated live reports cannot complete Redo. Both values must come from the same report and pass the existing transport limits (45–180 BPM and 70–100% SpO2). These limits are not normal-range classifications. The firmware's quality decision is used; the browser does not infer quality from whether a reading is normal. Older countdown/completion reports and paired JSON remain supported.

The uploaded older server does not forward countdown lines and timestamps cached snapshots as if they were current. Therefore the frontend deliberately asks for this bridge upgrade rather than silently using the older packets.

For diagnosis, start with `VITALHUB_SERIAL_DEBUG=1 node server.js` on the Pi. This logs raw sensor values; avoid sharing logs containing real patient measurements. No patient IDs or Supabase keys are needed by this bridge. It retains the original LAN listening behavior; keep it on a trusted kiosk network, not publicly exposed.

Tests from the frontend project root (Node 24):

```bash
node --test --test-isolation=none tests/sensorService.test.mjs sensor-server/protocol.test.cjs
```

## Continuous MAX30102 firmware update (November 2026)

The new firmware sends `Stabilizing signal`, `Collecting pulse waveform`, `Adjust finger - signal saturated`, `Low signal quality - keep still`, and `Live measurement`. The bridge translates acquisition stages to `pulse_progress` events. The firmware has no countdown. The page automatically listens on entry, starts its own 10-second countdown on the first qualified pair, shows incoming pairs, and freezes the latest fresh pair for review and Continue. It does not average the values or claim that waiting improves accuracy. Poor-quality or incomplete reports reset the window. A gap longer than 2.5 seconds between valid pairs also resets it, preventing a stale sample from completing the window. This freshness tolerance accommodates the roughly one-second report interval; it is not a clinically validated stability criterion. Redo requires removal and replacement, including when connecting during an ongoing finger cycle. Allow a full report interval (about one second) with the finger off. A sensor-data interruption invalidates the cycle and asks for removal before trying again. A 45-second browser timeout offers Try again; it does not send any firmware command.

This adapts the serial interface only. It does not change or validate `OxygenSaturationTracker.h` or flash the ESP32.

For a service installed at `/home/pi/vitalhub-v2`, run in Windows PowerShell from the VitalHub project folder (replace kiosk.local with your Pi hostname):

```powershell
scp .\sensor-server\protocol.cjs .\sensor-server\server.js .\sensor-server\diagnose-pulse.cjs pi@kiosk.local:/home/pi/vitalhub-v2/
```

Then in the Pi terminal:

```bash
sudo systemctl restart vitalhub-sensors.service
sudo journalctl -u vitalhub-sensors.service -n 30 --no-pager
```

Refresh the updated frontend as well. For a production deployment, rebuild and deploy `dist`. Do not start a second manual server alongside the systemd service.

### Serial readings work but the web page keeps waiting

Raw `[ESP32]` journal messages confirm serial input, but do not confirm that the running parser forwards pulse events. First identify the actual systemd service folder:

```bash
systemctl show vitalhub-sensors.service -p ExecStart -p WorkingDirectory
```

Copy `diagnose-pulse.cjs` into that sensor-server folder and run it there while the service stays running:

```bash
node diagnose-pulse.cjs
```

This listens to `ws://127.0.0.1:8081` for 45 seconds without opening USB or sending commands. Keep your finger off until ready, then place it. It should show `finger_detected`, signal-quality events and repeated pulse_sample pairs. The 10-second capture countdown is owned by the browser and will not appear in this diagnostic. Legacy firmware shows countdown events instead. If the journal shows readings but this diagnostic does not, check that **both server.js and protocol.cjs** in the service's actual folder are current. If the diagnostic receives events, check the browser's WebSocket address and refresh its frontend. A second argument can select another endpoint: `node diagnose-pulse.cjs ws://<pi-ip>:8081`.

On Heart Rate & SpO₂, keep your finger off the sensor until prompted, then place it. No Start button is needed. **Continue** saves the captured pair to the current check-up; **Redo** waits for a new finger cycle. Going back during acquisition cancels the browser attempt without saving partial results.
