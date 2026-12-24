#!/usr/bin/env python3
"""REST service that exposes VitalHub Raspberry Pi sensors to the kiosk UI."""
from __future__ import annotations

import os
import statistics
import time
from contextlib import contextmanager
from typing import Iterator

from flask import Flask, jsonify, request
from esp32_stream import HardwareError, SensorStream
try:
    from smbus2 import SMBus
    import RPi.GPIO as GPIO
    import VL53L1X
except ImportError:
    SMBus = None
    GPIO = None
    VL53L1X = None

app = Flask(__name__)

# GY-906 and VL53L1X: I2C pins 3 (SDA/GPIO2) and 5 (SCL/GPIO3), 3.3V and GND.
I2C_BUS = int(os.getenv("VITALHUB_I2C_BUS", "1"))
MLX90614_ADDRESS = int(os.getenv("VITALHUB_MLX90614_ADDRESS", "0x5A"), 0)
VL53L1X_ADDRESS = int(os.getenv("VITALHUB_VL53L1X_ADDRESS", "0x29"), 0)
# HX711 DT/DOUT -> BCM GPIO5 (physical pin 29); SCK -> BCM GPIO6 (pin 31).
HX711_DOUT_PIN = int(os.getenv("VITALHUB_HX711_DOUT_PIN", "5"))
HX711_SCK_PIN = int(os.getenv("VITALHUB_HX711_SCK_PIN", "6"))
# Set these two after calibration; weight measurement is refused until then.
HX711_OFFSET = float(os.getenv("VITALHUB_HX711_OFFSET", "0"))
HX711_COUNTS_PER_KG = float(os.getenv("VITALHUB_HX711_COUNTS_PER_KG", "1"))
# Measure the physical vertical distance from the VL53L1X lens to the platform.
SENSOR_TO_PLATFORM_CM = float(os.getenv("VITALHUB_SENSOR_TO_PLATFORM_CM", "210"))
# Set this to the ESP32 USB device (for example /dev/ttyUSB0) to use the
# firmware's JSON stream instead of reading sensors directly from Pi GPIO/I2C.
ESP32_SERIAL_PORT = os.getenv("VITALHUB_ESP32_SERIAL_PORT", "COM5")
ESP32_BAUD_RATE = int(os.getenv("VITALHUB_ESP32_BAUD_RATE", "115200"))

# Include the usual Vite local addresses. For a separate kiosk device, set
# VITALHUB_UI_ORIGINS to its exact origin(s), separated by commas.
ALLOWED_UI_ORIGINS = {
    origin.strip()
    for origin in os.getenv(
        "VITALHUB_UI_ORIGINS",
        "http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174",
    ).split(",")
    if origin.strip()
}


esp32 = SensorStream(ESP32_SERIAL_PORT, ESP32_BAUD_RATE)


def median(values: list[float]) -> float:
    if not values:
        raise HardwareError("No valid samples were received.")
    return float(statistics.median(values))


def mlx90614_object_celsius() -> float:
    # MLX90614 RAM register 0x07: object temperature, in 0.02 K units.
    with SMBus(I2C_BUS) as bus:
        raw = bus.read_word_data(MLX90614_ADDRESS, 0x07)
    raw = ((raw & 0xFF) << 8) | (raw >> 8)  # SMBus returns little-endian words.
    return raw * 0.02 - 273.15


@contextmanager
def ranging_sensor() -> Iterator[object]:
    sensor = VL53L1X.VL53L1X(i2c_bus=I2C_BUS, i2c_address=VL53L1X_ADDRESS)
    try:
        sensor.open()
        sensor.start_ranging(1)  # Long-distance mode; readings are millimetres.
        time.sleep(0.1)
        yield sensor
    finally:
        try:
            sensor.stop_ranging()
            sensor.close()
        except Exception:
            pass


class HX711:
    """Minimal HX711 driver for one four-load-cell platform."""
    def __init__(self, dout: int, sck: int) -> None:
        self.dout, self.sck = dout, sck
        GPIO.setmode(GPIO.BCM)
        GPIO.setup(self.sck, GPIO.OUT, initial=GPIO.LOW)
        GPIO.setup(self.dout, GPIO.IN)

    def read_raw(self, timeout_seconds: float = 2.0) -> int:
        deadline = time.monotonic() + timeout_seconds
        while GPIO.input(self.dout):
            if time.monotonic() >= deadline:
                raise HardwareError("HX711 is not ready. Check its power and DT wiring.")
            time.sleep(0.001)
        value = 0
        for _ in range(24):
            GPIO.output(self.sck, GPIO.HIGH)
            value = (value << 1) | GPIO.input(self.dout)
            GPIO.output(self.sck, GPIO.LOW)
        GPIO.output(self.sck, GPIO.HIGH)  # Select channel A, gain 128, next cycle.
        GPIO.output(self.sck, GPIO.LOW)
        return value - (1 << 24) if value & (1 << 23) else value


# Do not claim Pi GPIO pins when the ESP32 is the sensor controller.
scale = None if ESP32_SERIAL_PORT else HX711(HX711_DOUT_PIN, HX711_SCK_PIN)


def reading(value: float, unit: str, samples: int):
    return jsonify(value=round(value, 1), unit=unit, samples=samples,
                   measuredAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))


@app.post("/api/measurements/pulse")
def pulse():
    result = esp32.measure("pulse", request_id=request.args.get("request_id"))
    return jsonify(**result, measuredAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))


@app.get("/api/measurements/pulse/status")
def pulse_status():
    # Status polling never opens the serial port or starts a measurement.
    response = jsonify(esp32.pulse_status(request.args.get("request_id")))
    response.headers["Cache-Control"] = "no-store"
    return response

@app.after_request
def add_cors_headers(response):
    origin = request.headers.get("Origin")
    if origin in ALLOWED_UI_ORIGINS:
        response.headers["Access-Control-Allow-Origin"] = origin
        response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
        response.headers["Access-Control-Allow-Headers"] = "Content-Type"
        response.headers["Vary"] = "Origin"
    return response


@app.post("/api/measurements/temperature")
def temperature():
    if ESP32_SERIAL_PORT:
        value = esp32.measure("temperature")
        if not 30.0 <= value <= 43.0:
            raise HardwareError(f"Temperature {value:.1f}C is outside the accepted range.")
        return reading(value, "C", 1)
    values = [mlx90614_object_celsius() for _ in range(10)]
    value = median(values)
    if not 30.0 <= value <= 43.0:
        raise HardwareError(f"Temperature {value:.1f}C is outside the accepted range.")
    return reading(value, "C", len(values))


@app.post("/api/measurements/height")
def height():
    if ESP32_SERIAL_PORT:
        value = esp32.measure("height")
        if not 80.0 <= value <= 230.0:
            raise HardwareError(f"Height {value:.1f} cm is outside the accepted range.")
        return reading(value, "cm", 1)
    with ranging_sensor() as sensor:
        distances_mm = [sensor.get_distance() for _ in range(12)]
    values = [distance / 10 for distance in distances_mm if 100 < distance < 3000]
    value = SENSOR_TO_PLATFORM_CM - median(values)
    if not 80.0 <= value <= 230.0:
        raise HardwareError(f"Height {value:.1f} cm is outside the accepted range.")
    return reading(value, "cm", len(values))


@app.post("/api/measurements/weight")
def weight():
    if ESP32_SERIAL_PORT:
        value = esp32.measure("weight")
        if not 5.0 <= value <= 250.0:
            raise HardwareError(f"Weight {value:.1f} kg is outside the accepted range.")
        return reading(value, "kg", 1)
    if HX711_COUNTS_PER_KG == 1 and HX711_OFFSET == 0:
        raise HardwareError("The scale needs calibration before it can measure weight.")
    if scale is None:
        raise HardwareError("The Pi weight sensor is not configured.")
    raw_values = [scale.read_raw() for _ in range(20)]
    value = (median(raw_values) - HX711_OFFSET) / HX711_COUNTS_PER_KG
    variation_kg = (max(raw_values) - min(raw_values)) / abs(HX711_COUNTS_PER_KG)
    if variation_kg > 0.25:
        raise HardwareError("Please stand still on the scale, then try again.")
    if not 5.0 <= value <= 250.0:
        raise HardwareError(f"Weight {value:.1f} kg is outside the accepted range.")
    return reading(value, "kg", len(raw_values))


@app.errorhandler(Exception)
def handle_error(error):
    return jsonify(error=str(error)), 400 if isinstance(error, HardwareError) else 500


if __name__ == "__main__":
    app.run(
        host=os.getenv("VITALHUB_BIND_HOST", "0.0.0.0"),
        port=int(os.getenv("VITALHUB_PORT", "8080")),
    )
