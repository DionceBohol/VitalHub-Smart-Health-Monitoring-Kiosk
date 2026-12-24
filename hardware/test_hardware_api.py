import unittest
from unittest.mock import patch

from kiosk_hardware_service import app, esp32, HardwareError, ALLOWED_UI_ORIGINS


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_pulse_response(self):
        with patch.object(esp32, "measure", return_value={"heartRate": 72, "spo2": 98}) as measure:
            response = self.client.post("/api/measurements/pulse")
        measure.assert_called_once_with("pulse", request_id=None)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["spo2"], 98)
        self.assertEqual(response.json["heartRate"], 72)
        self.assertIn("measuredAt", response.json)

    def test_sensor_error_and_cors(self):
        origin = next(iter(ALLOWED_UI_ORIGINS))
        with patch.object(esp32, "measure", side_effect=HardwareError("Finger removed")):
            response = self.client.post("/api/measurements/pulse", headers={"Origin": origin})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json, {"error": "Finger removed"})
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], origin)

    def test_preflight(self):
        origin = next(iter(ALLOWED_UI_ORIGINS))
        response = self.client.options("/api/measurements/pulse", headers={"Origin": origin})
        self.assertEqual(response.status_code, 200)
        self.assertIn("POST", response.headers["Access-Control-Allow-Methods"])

    def test_progress_does_not_open_serial_and_is_not_cached(self):
        with patch.object(esp32, "start") as start:
            response = self.client.get("/api/measurements/pulse/status?request_id=new-test")
        start.assert_not_called()
        self.assertEqual(response.json["state"], "pending")
        self.assertEqual(response.json["requestId"], "new-test")
        self.assertEqual(response.headers["Cache-Control"], "no-store")

    def test_progress_correlation(self):
        with patch.object(esp32, "measure", return_value={"heartRate": 72, "spo2": 98}) as measure:
            self.client.post("/api/measurements/pulse?request_id=test-123")
        measure.assert_called_once_with("pulse", request_id="test-123")


if __name__ == "__main__":
    unittest.main()
