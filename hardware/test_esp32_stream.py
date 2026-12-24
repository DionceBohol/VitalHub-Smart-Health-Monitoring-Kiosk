import threading
import unittest

from esp32_stream import HardwareError, SensorStream


FINAL = '{"status":"success","heart_rate_bpm":72,"spo2_percent":98}'


class ProtocolTests(unittest.TestCase):
    def setUp(self):
        self.stream = SensorStream("test", 115200)
        # Tests never open a USB device.
        self.stream.start = lambda: None

    def feed_frame(self):
        for line in ("VITAL-HUB SENSOR DATA", "Weight      : 62.30 kg", "Height      : 170.1 cm", "Temperature : 36.5 C"):
            self.stream.feed(line)

    def request_with_lines(self, sensor, lines):
        ready = threading.Event()
        original_wait = self.stream.condition.wait

        def wait(timeout):
            ready.set()
            return original_wait(timeout)

        self.stream.condition.wait = wait
        output = []

        def run():
            try:
                output.append(self.stream.measure(sensor, timeout=0.5))
            except HardwareError as error:
                output.append(error)

        worker = threading.Thread(target=run)
        worker.start()
        self.assertTrue(ready.wait(1))
        for line in lines:
            self.stream.feed(line)
        worker.join(1)
        self.assertFalse(worker.is_alive())
        return output[0]

    def test_new_final_packet_returns_both_values(self):
        result = self.request_with_lines("pulse", ["Finger detected.", FINAL])
        self.assertEqual(result, {"heartRate": 72, "spo2": 98})

    def test_prior_patient_result_is_not_reused(self):
        self.stream.feed("Finger detected.")
        self.stream.feed(FINAL)
        self.assertIsInstance(self.request_with_lines("pulse", ["Heart Rate : 72 BPM", "SpO2 : 98 %", FINAL]), HardwareError)

    def test_no_finger_detection_cannot_complete(self):
        self.assertIsInstance(self.request_with_lines("pulse", [FINAL]), HardwareError)

    def test_finger_removed_and_unstable_signal_fail(self):
        for line in ("Measurement cancelled.", "Unable to obtain stable pulse reading."):
            result = self.request_with_lines("pulse", ["Finger detected.", line])
            self.assertIsInstance(result, HardwareError)

    def test_incomplete_or_invalid_final_packet_fails(self):
        for packet in ('{"status":"success","heart_rate_bpm":72}',
                       '{"status":"success","heart_rate_bpm":72,"spo2_percent":101}',
                       '{"status":"success","heart_rate_bpm":true,"spo2_percent":98}',
                       '{"status":"success","heart_rate_bpm":NaN,"spo2_percent":98}'):
            self.assertIsInstance(self.request_with_lines("pulse", ["Finger detected.", packet]), HardwareError)

    def test_pulse_json_never_fabricates_other_sensor_values(self):
        self.stream.feed(FINAL)
        self.assertEqual(self.stream.values, {})
        self.stream.feed('{"skin_temp_c":36.7}')
        self.assertEqual(set(self.stream.values), {"temperature"})

    def test_diagnostic_numbers_are_ignored(self):
        self.stream.feed("Valid BPM readings : 20")
        self.stream.feed("Temperature offset: 1.0")
        self.assertEqual(self.stream.values, {})

    def test_complete_text_frame(self):
        self.feed_frame()
        self.assertEqual({key: value[1] for key, value in self.stream.values.items()},
                         {"weight": 62.3, "height": 170.1, "temperature": 36.5})

    def test_cached_frame_after_blocking_pulse_is_discarded(self):
        self.stream.feed("Finger detected.")
        self.stream.feed(FINAL)
        self.feed_frame()
        self.assertEqual(self.stream.values, {})
        self.feed_frame()
        self.assertIn("temperature", self.stream.values)

    def test_fresh_scalar_and_no_cached_reuse(self):
        self.stream.feed('{"skin_temp_c":35}')
        self.assertEqual(self.request_with_lines("temperature", ['{"skin_temp_c":36.7}']), 36.7)
        with self.assertRaises(HardwareError):
            self.stream.measure("temperature", timeout=0)

    def test_concurrent_requests_rejected(self):
        self.stream.acquisition.acquire()
        try:
            with self.assertRaisesRegex(HardwareError, "Another sensor"):
                self.stream.measure("pulse")
        finally:
            self.stream.acquisition.release()

    def test_disconnect_is_reported(self):
        self.stream.error = "ESP32 disconnected"
        with self.assertRaisesRegex(HardwareError, "disconnected"):
            self.stream.measure("pulse")

    def arm_progress(self):
        self.stream.active_pulse = True
        self.stream.pulse_baseline = self.stream.sequence
        self.stream.progress = {"requestId": "current", "state": "waiting", "remainingSeconds": None}

    def test_firmware_driven_countdown(self):
        self.arm_progress()
        self.assertEqual(self.stream.pulse_status("current")["state"], "waiting")
        self.stream.feed("Finger detected.")
        self.assertEqual(self.stream.pulse_status("current")["state"], "detected")
        # Detection alone never invents a running timer.
        self.assertIsNone(self.stream.pulse_status("current")["remainingSeconds"])
        for seconds in (15, 14, 5, 1):
            self.stream.feed(f"Time remaining: {seconds} seconds")
            self.assertEqual(self.stream.pulse_status("current")["remainingSeconds"], seconds)
        self.stream.feed("PULSE FINAL RESULT")
        self.assertEqual(self.stream.pulse_status("current")["state"], "processing")

    def test_old_or_unpaired_countdown_does_not_mark_detection(self):
        self.stream.feed("Finger detected.")
        self.arm_progress()
        self.stream.feed("Time remaining: 8 seconds")
        self.assertEqual(self.stream.pulse_status("current")["state"], "waiting")
        self.assertEqual(self.stream.pulse_status("other-test")["state"], "pending")

    def test_invalid_countdown_ignored(self):
        self.arm_progress()
        self.stream.feed("Finger detected.")
        self.stream.feed("Time remaining: 99 seconds")
        self.assertIsNone(self.stream.pulse_status("current")["remainingSeconds"])

    def test_no_detection_timeout_explains_missing_event(self):
        with self.assertRaisesRegex(HardwareError, "No new finger-detected event"):
            self.stream.measure("pulse", timeout=0, request_id="current")
        self.assertEqual(self.stream.pulse_status("current")["state"], "error")

    def test_detected_but_no_final_timeout_explains_missing_result(self):
        result = self.request_with_lines("pulse", ["Finger detected.", "Time remaining: 1 seconds"])
        self.assertIn("Finger was detected, but no final", str(result))

    def test_max30102_init_failure(self):
        self.stream.feed("MAX30102: ERROR - Sensor not detected!")
        with self.assertRaisesRegex(HardwareError, "MAX30102 sensor not detected"):
            self.stream.measure("pulse", timeout=0)


if __name__ == "__main__":
    unittest.main()
