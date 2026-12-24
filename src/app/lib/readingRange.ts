// General screening references, not a diagnosis or device validation.
// Forehead display thresholds supplied by the user; shared with healthComments.ts.
// These thresholds do not establish calibration or clinical accuracy of the sensor.
// Adult resting pulse: https://www.heart.org/en/health-topics/high-blood-pressure/the-facts-about-high-blood-pressure/all-about-heart-rate-pulse
// SpO2: https://www.fda.gov/consumers/consumer-updates/pulse-oximeter-basics
export const foreheadTemperatureReference = { min: 35.4, max: 37.4, fever: 38.0 } as const;

export const readingRanges = {
  temperature: foreheadTemperatureReference,
  heartRate: { min: 60, max: 100 },
  spo2: { min: 95, max: 100 },
} as const;

export function readingRange(kind: keyof typeof readingRanges, value: number | null | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value))
    return { className: "text-slate-500", label: "" };
  const { min, max } = readingRanges[kind];
  return value >= min && value <= max
    ? { className: "text-emerald-600", label: "Within reference range" }
    : { className: "text-red-700", label: "Outside reference range" };
}

// Adult reference comparison only, not clinical validation of the device.
// https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings
// https://www.nhlbi.nih.gov/health/low-blood-pressure
export function bloodPressureRange(
  kind: "systolic" | "diastolic",
  value: number | null | undefined,
) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
    return { className: "text-slate-500", label: "No reading" };
  const [min, upper] = kind === "systolic" ? [90, 120] : [60, 80];
  return value >= min && value < upper
    ? { className: "text-emerald-600", label: "Within adult reference range" }
    : { className: "text-red-700", label: "Outside adult reference range" };
}
