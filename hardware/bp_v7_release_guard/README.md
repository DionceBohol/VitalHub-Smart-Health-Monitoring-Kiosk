# V7 pressure release guard — bench validation required

This sketch is based on the V7 source supplied in the chat. It has not been
compiled for the ESP32 or flashed by this change. Open `bp_v7_release_guard.ino`
in Arduino IDE with the existing ESP32-WROOM-32 board configuration to compile
and upload to the **separate BP ESP32**. Updating the web app alone does not
install this firmware. Also copy the updated `bp-server/protocol.cjs` to the Pi
BP service directory and restart that service.

## Hardware assumption

The supplied sketch uses pump GPIO 25 (LOW = off) and valve GPIO 27 (LOW = open),
with a normally-open valve. Confirm this against the actual driver/valve wiring.
If the cuff remains inflated with pump off and valve open, inspect the valve,
exhaust path, tubing and sensor; software cannot clear a blocked or failed valve.
Keep testing off people and use an independent pressure gauge and physical
release method. This remains an unvalidated prototype.

## Changes

- Every measurement abort switches pump off and valve open before reporting it,
  then monitors release. The open command stays applied even on release failure.
- Before autozero, verify pressure using the existing baseline. Never redefine
  residual pressure as a new zero. Calibration offsets can cause a conservative
  lockout; resolve calibration against a known vented reference, not by bypassing
  the check while a cuff is pressurized.
- Release confirmation requires signed sensor pressure within ±2 mmHg for one
  second. A 15-second timeout locks out inflation, valve-close and zero commands
  until reset. These are bench-test tolerances needing verification on this
  hardware, not a guarantee of actual zero pressure or clinical safety.
- Release is checked after a successful run too, before publishing its result.
- Inflation stall checking also applies below 30 mmHg: failure to gain the
  existing 5 mmHg per four-second interval aborts rather than waiting for the
  overall timeout.
- Failed waveform/pulse quality reports an error instead of a completed result.
  This detects a failed measurement, not guaranteed arm presence. An empty cuff
  can still develop pressure; pump/valve artifacts can resemble a signal.
- `x` works while idle as well as during the existing measurement loops. Queued
  commands are discarded on release completion or failure to avoid a restart.

## Verification before use

Compile in Arduino IDE, confirm output polarity with pump power disconnected,
and validate on a supervised bench with an independent gauge. Check an empty
cuff, disconnected/leaking tubing, failed-quality result, and release failure.
Confirm the pump goes off and valve remains open, the measured pressure really
falls, no new run starts automatically, and release failure stays locked.
Do not reset/retry a release failure until pressure is physically relieved and
the cause is corrected. A power/USB failure, a stuck valve, or a sensor stuck
near its zero voltage cannot be proven safe by this software.

Release telemetry (`releasing`, `released`) is printed to serial. After an error
the web client disconnects, so its pressure is a last reading, not live release
confirmation. Release failures are also logged by the Pi bridge. Do not infer
full deflation from a closed error screen or a displayed zero alone.
