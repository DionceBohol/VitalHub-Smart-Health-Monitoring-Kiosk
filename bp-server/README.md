# Separate BP ESP32 on Raspberry Pi

The BP bridge supports the supplied **VITAL-HUB BP V8.2.2 QUALITY**, **V7 FINAL**
and older prototype firmware. It uses 115200 baud, `help` to identify the board,
and `bp` only after the kiosk Start button is clicked. It reads `pulse_bpm`
from the completed run; it does not calculate pulse from cuff pressure.
The V7/V8 `measurement_valid` flag is an algorithm quality flag, **not clinical
validation**. All BP/pulse estimates remain labeled unvalidated.

## One-time Pi setup

1. Copy this updated `bp-server` folder to the Pi, excluding Windows
   `node_modules`. Open a terminal inside that folder.
2. Install its dependencies on the Pi: `npm ci`.
3. Identify the **BP** board using `npm run ports` and
   `ls -l /dev/serial/by-id/`. With two ESP32 boards, do not assume ttyUSB0 is BP.
   Compare the port list with the BP board disconnected/reconnected while idle.
   Do not let both bridges open the same serial device.
4. Run `cp bp-service.env.example bp-service.env`, then edit `bp-service.env`
   and replace the placeholder with the BP board's exact serial path.
   If the two boards have indistinguishable IDs, use a verified
   `/dev/serial/by-path/` path and keep the same USB socket.
5. Start it with `sh start-bp-service.sh`. Keep that terminal open.
   Once it says “BP firmware identified”, use the web app Start Measurement.
   On future boots, run only `sh start-bp-service.sh` from this folder.

For serial permission errors, check the Pi user's membership in `dialout`.
For port-in-use errors, close Serial Monitor or the other process holding that
board. Do not reset/disconnect a board during an active pump cycle.

## Web app connection

- General sensor bridge: port **8081**, its own ESP32.
- BP bridge: port **8082**, the separate BP ESP32.
- In the laptop project's `.env.local`, the existing
  `VITE_SENSOR_WS_URL=ws://127.0.0.1:8081` works when **Chromium runs on the Pi**.
  BP now automatically uses that same host with port 8082.
- If testing in a **laptop browser**, set the sensor URL to
  `ws://<PI-IP>:8081`. BP follows the Pi address automatically.
- An explicit `VITE_BP_WS_URL` takes priority. Remove an old laptop override
  or change it to `ws://<PI-IP>:8082`.
- Restart Vite after changing environment settings; rebuild if serving `dist`.
  The browser still opens the laptop's current web address, port 5173.

## Saving BP readings

Run `supabase/use_existing_bp_columns.sql` in the project's Supabase SQL Editor.
It changes the existing SYS/DIA columns to numeric and fills previously empty
pairs from saved prototype records without overwriting existing BP values.
After a complete BP reading, return to the measurement chooser and tap
**Submit measurements**. This saves SYS/DIA, including decimals, into
`health_measurements.systolic` and `health_measurements.diastolic` on the current
patient/check-up row, while retaining source/validation data in `bp_prototype`.
BP-only check-ups can be submitted. Failed writes stay on the chooser with a
retryable error; refresh is not required after the migration.

Patient history displays the saved readings as prototype data. Certificate
BP fields, optical heart-rate readings and health
classification are not populated from prototype estimates. MAP is not shown
on the BP result screen or stored in the prototype record.

## Separate finger sensor

The heart-rate/SpO₂ page now uses the MAX30102 on the general sensor ESP32,
through the sensor bridge on port 8081. BP `pulse_bpm` is not substituted for
that reading. Copy the current sensor-server files to the Pi as well; they
forward finger detection and the firmware's ten-second countdown.

## V8.2.5 compatibility update

The bridge recognizes the V8.2.5 `QUALITY` and `QUALITY READY` banners,
including build `2026-11-18-movement-advisory-1`. It retains the `bp`/`help`
commands, 115200 baud, result fields, and independent cuff-release handshake.
The added movement assessment fields are advisory and are not currently
forwarded to the web UI or saved with the reading. They do not override
`measurement_valid` or cuff-release requirements.

If the Nov 16 deflation-timeout update is already installed, replace only
`protocol.cjs` and restart the service while idle. Otherwise deploy both service
files and the updated frontend as described under deflation-timeout recovery.

## V8.2.2 compatibility update

Replace both `protocol.cjs` and `server.cjs` in the Pi's existing BP-service folder with these copies
and restart the BP service while idle. Refresh the web app after updating its
frontend. No port or baud-rate changes are needed for this firmware version.

The bridge recognizes the V8.2.2 banner, V8 deflation stage, final JSON and
`release_unconfirmed` errors, including errors before the start marker.
After a recognized V8.2.2 signal-quality failure or incomplete estimate, the
web page waits for a fresh `cuff_release` event with `released: true`,
`ready_for_start: true`, and a finite pressure within ±2 mmHg (the firmware's
release window). It then offers **Try Again**. Tapping this button starts one
new attempt; no automatic retry is sent and the failed reading is not saved.
The bridge allows 15 seconds for release confirmation; the web monitor has a
20-second fallback timeout. Missing confirmation keeps starts locked.

V8's `release_unconfirmed` can also enter this bounded waiting state: the
firmware keeps monitoring release after its own timeout. A later explicit
successful release/readiness event permits a manual retry, even when its
`reason` still describes the earlier timeout. A near-zero number alone does
not unlock starts. Repeated errors do not extend the waiting deadline.

Inflation/pressure faults, unknown errors, reboot, USB loss, and absence of
confirmation by the bridge deadline still require a local equipment check
and service restart. A later release confirmation cannot clear these faults. V7/legacy failure handling
is unchanged because these versions do not provide the V8 release handshake.

### Deflation-timeout recovery

For recognized V8 firmware, `deflation_timeout` during an acknowledged run
discards that attempt and waits for the same explicit release/readiness
handshake before offering a **manual Try Again**. Both the text error and JSON
error are handled, regardless of their order. A failed release check, a low
pressure number alone, or the text “Ready” message cannot unlock the bridge.

This fault allows a bounded **30-second release-only wait** in the service and
a **35-second fallback** in the web client. The Nov 16 log confirmed release
about 20 seconds after aborting. Repeated errors do not extend the deadline;
missing confirmation or a subsequent hardware fault keeps the service locked.
The firmware's inflation/deflation limits are unchanged. Check the cuff and
tubing before retrying; this update does not fix slow physical deflation.

Deploy **both `protocol.cjs` and `server.cjs`**, restart `vitalhub-bp.service`
once while idle, and update/refresh the frontend (`src/app/lib/bpPrototype.ts`).
No firmware reflash is needed for the logged V8 firmware's release handshake.

The supplied firmware attempts pump-off/valve-open release and checks pressure
against its current calibration. Serial compatibility tests do not verify
valve operation, calibration, actual cuff release, or medical accuracy.

## Bench safety and testing

This remains an unvalidated bench prototype, not for use on people. A browser
disconnect, timeout, or Ctrl+C does not stop the pump. V7 checks `x` during
inflation/deflation, but this bridge does not expose a remote emergency-stop
button and does not promise an immediate stop in every firmware phase.
Keep local supervision and a physical means of stopping/releasing the setup.
Hardware faults lock further starts until the hardware is checked and service restarted.
No automatic retry or start-on-connect is used.

Software tests use synthetic serial messages and do not run the pump.
No firmware pressure limits, calibration, or algorithms were changed.
