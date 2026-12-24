# VitalHub Raspberry Pi hardware service

Run this on the Raspberry Pi, not on the development computer.

1. Enable I2C: `sudo raspi-config` → Interface Options → I2C.
2. Install the dependencies: `python3 -m pip install -r hardware/requirements.txt`.
3. Connect the GY-906 and VL53L1X to I2C (SDA pin 3, SCL pin 5, 3.3V and GND).
4. Connect the HX711's DT/DOUT to BCM GPIO5 (physical pin 29) and SCK to BCM GPIO6 (pin 31). Its four load cells must be wired as one Wheatstone bridge into E+/E-/A+/A-.
5. Set the scale and height calibration before starting the service:

```bash
export VITALHUB_SENSOR_TO_PLATFORM_CM=210
export VITALHUB_HX711_OFFSET=<empty-platform-raw-reading>
export VITALHUB_HX711_COUNTS_PER_KG=<raw-count-change-for-one-kg>
python3 hardware/kiosk_hardware_service.py
```

The React kiosk calls the service at `http://127.0.0.1:8080`. If its UI runs on a different device, set `VITE_HARDWARE_API_URL` to the Pi's address when building it. Also allow that UI's origin before starting the service, for example: `export VITALHUB_UI_ORIGINS=http://ui-host.local:5174`.

For a kiosk UI running on another computer, the Pi service must also listen on the network:

```bash
export VITALHUB_BIND_HOST=0.0.0.0
export VITALHUB_UI_ORIGINS=http://<kiosk-computer-ip>:5174
python3 hardware/kiosk_hardware_service.py
```

On the kiosk computer, add `VITE_HARDWARE_API_URL=http://<pi-ip>:8080` to `.env.local`, then restart the Vite server (or rebuild the production app).

The USB barcode scanner operates as a keyboard. It does not require this sensor service. The supplied ESP32 firmware now supports the finger sensor (BPM and SpO₂), but does not supply blood pressure. The existing blood-pressure demo is not a real sensor measurement.

## ESP32 sensor firmware via USB

The supplied combined ESP32 firmware runs at 115200 baud. It prints labelled weight, height, and temperature frames, and a final JSON packet for each successful finger test. Older JSON weight/height/temperature firmware is also supported. Connect the ESP32 to the Pi by USB, then identify its device name:

```bash
ls /dev/ttyUSB* /dev/ttyACM*
```

Start the service using that device (replace `/dev/ttyUSB0` if needed):

```bash
export VITALHUB_ESP32_SERIAL_PORT=/dev/ttyUSB0
export VITALHUB_ESP32_BAUD_RATE=115200
python3 hardware/kiosk_hardware_service.py
```

The Pi user needs serial-port access: `sudo usermod -aG dialout $USER`, then sign out and back in. With `VITALHUB_ESP32_SERIAL_PORT` set, the service reads the ESP32 instead of Pi GPIO/I2C sensors. Keep `esp32_stream.py` beside `kiosk_hardware_service.py` when copying the updated service to the Pi.

## BPM and SpO₂: 15-second finger test

1. Run `supabase/add_spo2.sql` in Supabase SQL Editor before using the updated app. This adds the nullable SpO₂ column without altering existing records or policies.
2. Close Arduino Serial Monitor and any other program using the ESP32 USB port. Run only one hardware-service process. The service holds one persistent serial connection to avoid resetting/re-taring the ESP32 on each request. Keep the scale empty during initial firmware startup/tare.
3. Restart the Python service after copying **both** Python files. Refresh the web app (restart Vite if `.env.local` changed; rebuild if serving `dist`).
4. On Heart Rate & SpO₂, remove your finger, press **Start Measurement**, then place your finger on the MAX30102. Keep it still for 15 seconds and wait for both results.
5. Remove your finger before Redo. The firmware waits for finger removal before allowing another test.

The web page now polls `/api/measurements/pulse/status` for the current request.
It shows waiting for finger, finger detected, the firmware's live `Time remaining: N seconds` countdown, and final-result processing.
The timer does not advance without firmware messages. A stalled number means no newer countdown has arrived; it does not prove the hardware is still measuring.
Restart the Python service after installing this update so the status endpoint becomes available.
If the page stays on waiting for finger, the service has not received a NEW `Finger detected.` event. This differs from detecting a finger but timing out before final JSON.
To inspect firmware directly, stop the Python service first, then use Serial Monitor at 115200 baud. Look for `MAX30102: OK` (or its initialization error), `Finger detected.`, countdown lines, and the final JSON. Close Serial Monitor before restarting the service. Do not change thresholds or wiring based only on the web timeout.

The firmware starts automatically on finger detection; it does not accept a web start command. The web request arms a listener for a **new** `Finger detected.` event and the matching final line:

```json
{"status":"success","heart_rate_bpm":72,"spo2_percent":98}
```

Those numbers are a protocol example, not fallback measurements. Repeated `Heart Rate`/`SpO2` text lines are ignored because they contain the last test's values. Early removal or an unstable signal is reported as an error; no fabricated result is saved. The API allows up to 45 seconds to place a finger and finish the 15-second test. After a browser abort/navigation, the server may remain busy until this wait expires.

The Windows service can also be used if the ESP32 is plugged into that Windows PC. Select its actual Device Manager COM port in PowerShell, for example:

```powershell
$env:VITALHUB_ESP32_SERIAL_PORT="COM5"
python hardware/kiosk_hardware_service.py
```

If the ESP32 is plugged into the Pi, run the service on the Pi and set `VITE_HARDWARE_API_URL=http://<pi-ip>:8080` in the frontend's `.env.local`. `VITALHUB_UI_ORIGINS` on the service must include the exact address used to open the web app (scheme, host, and port). Do not change Supabase credentials for this local sensor connection.

Protocol/API tests (no hardware needed):

```bash
python3 -m unittest discover -s hardware -p 'test_*.py' -v
```
