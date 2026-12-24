import type { MeasurementChoice } from "./checkupFlow";
import type { CheckupMeasurements } from "./measurementRecords";
import type { BpPrototypePreview } from "./bpPulseSession";

const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/** Only accepted readings from this check-up get a completion check. */
export function measurementCardReading(
  choice: MeasurementChoice,
  completed: MeasurementChoice[],
  readings: CheckupMeasurements,
  prototype: BpPrototypePreview | null,
): { value: string; note?: string } | null {
  if (!completed.includes(choice)) return null;
  if (choice === "bloodPressure") {
    return prototype?.algorithmValid !== false &&
      positive(prototype?.systolic) &&
      positive(prototype?.diastolic)
      ? {
          value: `${prototype.systolic}/${prototype.diastolic} mmHg`,
          note: "Unvalidated prototype estimate",
        }
      : null;
  }
  if (choice === "heartRate") {
    return positive(readings.heartRate) && positive(readings.spo2)
      ? { value: `${readings.heartRate} BPM · ${readings.spo2}% SpO₂` }
      : null;
  }
  const value = readings[choice];
  if (!positive(value)) return null;
  const unit = { temperature: "°C", height: "cm", weight: "kg" }[choice];
  return { value: `${value.toFixed(1)} ${unit}` };
}
