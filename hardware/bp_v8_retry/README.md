# BP firmware and retry update

Build: `2026-11-13-retry-1`

`src/bp.cpp` is the complete updated version of the supplied V8.2.2 firmware. The original attachment and your existing external PlatformIO project have not been changed. This version has compiled successfully but has not been uploaded to your ESP32 or tested on the physical cuff.

## What changed

- The Pi bridge now recognizes `sampling_overrun` as a recoverable failed reading. Previously this firmware error kept the bridge locked even after the ESP32 confirmed release.
- Repeated quality-error messages while waiting for release no longer change a recoverable failure into a permanent lock.
- Failed/null results finish with a fresh pressure-release check before advertising readiness.
- Bulk capture diagnostics are available with the idle-only `diagnostics` command instead of delaying readiness during every measurement.
- The Pi log includes the firmware failure reason and available sampling/signal counters.

The existing sensor calibration, pins, pressure limits and measurement quality checks are unchanged. A null result is not converted to a valid reading.

## Expected retry behavior

1. A failed measurement reports its error and null readings.
2. The firmware commands the pump off and the release valve open.
3. The existing release check must measure pressure within ±2 mmHg continuously for 500 ms.
4. A fresh `cuff_release` event with both `released: true` and `ready_for_start: true` allows the web app to offer another attempt.
5. Tap **Try Again** to request the next measurement. There is no automatic reinflation.

An unconfirmed release, sensor failure or other hardware fault still blocks retry. Do not use a service restart to bypass an unresolved release fault. The Pi allows 15 seconds for recovery confirmation and the web client allows 20 seconds; recovery outside those windows is not treated as an ordinary retry.

## Install the update

Perform the update while the cuff is fully released and no measurement is running.

### 1. Upload the firmware to the BP ESP32

Open this folder as a PlatformIO project:

```text
.\hardware\bp_v8_retry
```

Connect the separate BP ESP32 to the laptop, select its upload port, and use PlatformIO **Upload**. The provided configuration targets `esp32dev` (ESP32-WROOM).

Alternatively, replace the active BP source file in your existing BP PlatformIO project with this complete `src/bp.cpp`. Do not leave two source files defining `setup()` and `loop()` in the same project.

Reconnect the BP ESP32 to the Pi. The startup output includes:

```text
BP build: 2026-11-13-retry-1
```

The original `VITAL-HUB BP V8.2.2 QUALITY READY` identification remains compatible with the bridge.

### 2. Copy both updated BP service files

Even if you copied the service earlier, copy these versions again. Run this in **Windows PowerShell on the laptop**, not in the Pi SSH terminal:

```powershell
scp ".\bp-server\server.cjs" ".\bp-server\protocol.cjs" pi@kiosk.local:/home/pi/bp-server/
```

`kiosk.local` is an example hostname. If it is unavailable, run `hostname -I` on the Pi and replace the address in the command with its current network address.

### 3. Restart the existing Pi service once

Run these in the **Pi terminal**:

```sh
node --check /home/pi/bp-server/server.cjs
node --check /home/pi/bp-server/protocol.cjs
sudo systemctl restart vitalhub-bp.service
sudo systemctl status vitalhub-bp.service --no-pager
```

Refresh the web app. Use the existing systemd service; starting `start-bp-service.sh` alongside it creates a second process competing for port 8082 and the ESP32 serial port.

## If readings still return null

The code audit found one `bp` command per accepted web start, with no automatic retries. Firmware live telemetry already skips frames when serial output space is insufficient. This does not establish why failures seem more frequent when started from the web.

The firmware performs 64 ADC reads per sample with a 10 ms sample interval. It rejects captures with missed sampling slots. Keep those quality checks in place and use the new diagnostics to distinguish sampling delays from weak-signal failures.

After a failed attempt, inspect:

```sh
sudo journalctl -u vitalhub-bp.service -n 150 --no-pager
```

Look for `BP firmware failure:` followed by the reason and counters. Successful recovery logs:

```text
Cuff release confirmed. Ready for a new manually requested BP measurement.
```

For detailed capture output, the firmware accepts `diagnostics` only while idle and released. Enable `trace on` before a capture if raw waveform output is needed. Only one program may own the ESP32 serial port at a time; do not open a serial monitor alongside the running service.

## Verification

- ESP32 firmware compiled successfully with PlatformIO / Espressif32 7.1.3.
- All 41 BP protocol/client tests passed, including all 17 quality-failure reasons found in the firmware, repeated errors, confirmed release, a successful second attempt, and hardware-fault lockouts.
- JavaScript syntax checks passed for both service files.
- Physical cuff behavior and the frequency of null readings still require a supervised bench check after installation.

