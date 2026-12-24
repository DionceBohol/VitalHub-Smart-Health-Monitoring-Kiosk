"""Single persistent USB reader for the supplied VitalHub ESP32 firmware.

Only the final JSON packet completes a pulse test; the repeated text values
are deliberately ignored. No missing sensor value is replaced with a default.
"""
import json
import math
import re
import threading
import time

import serial


class HardwareError(RuntimeError):
    pass


def number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if math.isfinite(value) else None


class SensorStream:
    def __init__(self, port, baud):
        self.port, self.baud = port, baud
        self.condition = threading.Condition()
        self.acquisition = threading.Lock()
        self.thread = None
        self.error = None
        self.sequence = 0
        self.values = {}
        self.frame = None
        self.discard_next_frame = False
        self.pulse_start = 0
        self.pulse_result = None
        self.finger_present = False
        self.sensor_error = None
        self.active_pulse = False
        self.pulse_baseline = 0
        self.progress = {"requestId": None, "state": "idle", "remainingSeconds": None}

    def pulse_status(self, request_id):
        with self.condition:
            if not request_id or self.progress["requestId"] != request_id:
                return {"requestId": request_id, "state": "pending", "remainingSeconds": None}
            return dict(self.progress)

    def _progress(self, state, remaining=None):
        self.progress.update(state=state, remainingSeconds=remaining)

    def start(self):
        with self.condition:
            if self.thread is None or not self.thread.is_alive():
                self.error = None
                self.values = {}
                self.frame = None
                self.pulse_start = 0
                self.pulse_result = None
                self.finger_present = False
                self.sensor_error = None
                self.thread = threading.Thread(target=self._read, daemon=True)
                self.thread.start()

    def _read(self):
        try:
            # Keep this port open across requests; reopening can reset/re-tare
            # an ESP32. Only this thread owns and reads the serial device.
            with serial.Serial(self.port, self.baud, timeout=0.25) as device:
                device.reset_input_buffer()
                pending = b""
                while True:
                    pending += device.readline()
                    while b"\n" in pending:
                        raw, pending = pending.split(b"\n", 1)
                        line = raw.decode("utf-8", errors="replace").strip()
                        if line:
                            self.feed(line)
                    if len(pending) > 8192:
                        raise HardwareError("ESP32 sent an oversized line. Check the configured baud rate.")
        except (serial.SerialException, OSError, HardwareError) as error:
            with self.condition:
                self.error = f"ESP32 connection failed on {self.port}: {error}. Check USB and close Serial Monitor."
                self.condition.notify_all()

    def feed(self, line):
        """Consume one complete firmware line (also used by protocol tests)."""
        with self.condition:
            self.sequence += 1
            seq = self.sequence
            countdown = re.fullmatch(r"Time remaining:\s*(\d+)\s+seconds", line)
            if line == "Finger detected.":
                self.finger_present = True
                self.pulse_start = seq
                self.pulse_result = None
                self.frame = None
                # Firmware samples the other sensors BEFORE blocking for pulse.
                self.discard_next_frame = True
                if self.active_pulse:
                    self._progress("detected")
            elif countdown:
                if self.active_pulse and self.pulse_start > self.pulse_baseline:
                    seconds = int(countdown[1])
                    if 0 <= seconds <= 15:
                        self._progress("measuring", seconds)
            elif line == "PULSE FINAL RESULT":
                if self.active_pulse and self.pulse_start > self.pulse_baseline:
                    self._progress("processing", 0)
            elif line in ("Finger removed!", "Finger removed.", "MAX30102 ready for next measurement."):
                self.finger_present = False
                if self.active_pulse and self.pulse_start <= self.pulse_baseline:
                    self._progress("waiting")
            elif line.startswith("MAX30102: ERROR"):
                self.sensor_error = "ESP32 reports MAX30102 sensor not detected. Ask staff to check its wiring and power."
            elif line == "MAX30102: OK":
                self.sensor_error = None
            elif line in ("Measurement cancelled.", "Unable to obtain stable pulse reading."):
                if self.pulse_start:
                    self.pulse_result = (self.pulse_start, None, "Finger removed or signal unstable. Remove your finger, then retry.")
            elif line == "VITAL-HUB SENSOR DATA":
                self.frame = None if self.discard_next_frame else {}
                self.discard_next_frame = False
            elif line.startswith("{"):
                try:
                    payload = json.loads(line)
                except ValueError:
                    payload = None
                if isinstance(payload, dict):
                    if "heart_rate_bpm" in payload or "spo2_percent" in payload:
                        bpm = number(payload.get("heart_rate_bpm"))
                        spo2 = number(payload.get("spo2_percent"))
                        if self.pulse_start:
                            # These bounds match the firmware's acceptance filters,
                            # not a clinical assessment of the patient's health.
                            valid = payload.get("status") == "success" and bpm is not None and spo2 is not None and 45 <= bpm <= 180 and 70 <= spo2 <= 100
                            result = {"heartRate": bpm, "spo2": spo2} if valid else None
                            self.pulse_result = (self.pulse_start, result, None if valid else "ESP32 returned an invalid pulse result. Please retry.")
                    else:
                        for key, field in (("temperature", "skin_temp_c"), ("height", "height_cm"), ("weight", "weight_kg")):
                            value = number(payload.get(field))
                            if value is not None:
                                self.values[key] = (seq, value)
            elif self.frame is not None:
                match = re.fullmatch(r"(Weight|Height|Temperature)\s*:\s*([-+]?\d+(?:\.\d+)?)\s*(kg|cm|C)", line)
                if match:
                    key = match[1].lower()
                    expected = {"weight": "kg", "height": "cm", "temperature": "C"}
                    if match[3] == expected[key]:
                        self.frame[key] = float(match[2])
                        if len(self.frame) == 3:
                            self.values.update({key: (seq, value) for key, value in self.frame.items()})
                            self.frame = None
            self.condition.notify_all()

    def measure(self, sensor, timeout=None, request_id=None):
        if not self.port:
            raise HardwareError("Configure VITALHUB_ESP32_SERIAL_PORT for the finger sensor.")
        if not self.acquisition.acquire(blocking=False):
            raise HardwareError("Another sensor test is running. Wait for it to finish, then retry.")
        try:
            self.start()
            deadline = time.monotonic() + (timeout if timeout is not None else (45 if sensor == "pulse" else 10))
            with self.condition:
                baseline = self.sequence
                if sensor == "pulse":
                    self.active_pulse = True
                    self.pulse_baseline = baseline
                    self.progress = {"requestId": request_id, "state": "remove_finger" if self.finger_present else "waiting", "remainingSeconds": None}
                while True:
                    if self.error:
                        raise HardwareError(self.error)
                    if sensor == "pulse":
                        if self.sensor_error:
                            raise HardwareError(self.sensor_error)
                        if self.pulse_result and self.pulse_result[0] > baseline:
                            _, result, error = self.pulse_result
                            if error:
                                raise HardwareError(error)
                            self._progress("complete", 0)
                            return result
                    elif sensor in self.values and self.values[sensor][0] > baseline:
                        return self.values[sensor][1]
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        if sensor == "pulse":
                            message = ("Finger was detected, but no final BPM/SpO2 result arrived. Ask staff to check the ESP32 serial output."
                                       if self.pulse_start > baseline else
                                       "No new finger-detected event arrived from ESP32. Remove and replace your finger. If this persists, check MAX30102 startup and serial output.")
                        else:
                            message = f"No fresh {sensor} reading received from ESP32."
                        raise HardwareError(message)
                    self.condition.wait(remaining)
        except HardwareError:
            if sensor == "pulse":
                with self.condition:
                    self._progress("error")
            raise
        finally:
            if sensor == "pulse":
                with self.condition:
                    self.active_pulse = False
            self.acquisition.release()
