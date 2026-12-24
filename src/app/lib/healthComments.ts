import type { CheckupMeasurements } from "./measurementRecords";
import type { MeasurementChoice } from "./checkupFlow";
import type { BpPrototypePreview } from "./bpPulseSession";
import { foreheadTemperatureReference } from "./readingRange.ts";

export type HealthComment = {
  key: string;
  title: string;
  status: string;
  message: string;
  tone: "neutral" | "normal" | "review" | "urgent";
};
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

// Screening references reviewed 2026-10-29; these are not diagnoses.
// BMI (20+): https://www.cdc.gov/bmi/adult-calculator/bmi-categories.html
// Forehead display reference: user-supplied 35.4–37.4 °C; see readingRange.ts.
// Fever: https://www.nhs.uk/symptoms/fever-in-adults/
// Low temperature: https://www.nhs.uk/conditions/hypothermia/
export function healthComments(
  readings: CheckupMeasurements,
  completed: MeasurementChoice[],
  age: number | null,
  prototype: BpPrototypePreview | null,
): HealthComment[] {
  let bmi: HealthComment = {
    key: "bmi",
    title: "BMI",
    status: "Not available",
    message: "Both height and weight are needed to calculate BMI.",
    tone: "neutral",
  };
  if (
    completed.includes("height") &&
    completed.includes("weight") &&
    positive(readings.height) &&
    positive(readings.weight)
  ) {
    const value = readings.weight / (readings.height / 100) ** 2;
    if (Number.isFinite(value)) {
      const shown = value.toFixed(1);
      if (age === null || age < 20) {
        bmi = {
          ...bmi,
          status: `${shown} kg/m² · Clinic review`,
          message:
            age === null
              ? "Age could not be confirmed. Ask clinic staff to interpret your BMI."
              : "For patients under 20, BMI needs an age- and sex-specific assessment by clinic staff.",
          tone: "neutral",
        };
      } else {
        const category =
          value < 18.5
            ? "Underweight range"
            : value < 25
              ? "Healthy weight range"
              : value < 30
                ? "Overweight range"
                : "Obesity range";
        bmi = {
          ...bmi,
          status: `${shown} kg/m² · ${category}`,
          message:
            value >= 18.5 && value < 25
              ? "Your calculated BMI is within the adult healthy weight range. BMI alone does not establish overall health."
              : "Your calculated BMI is outside the adult healthy weight range. Discuss it with clinic staff; BMI is only a screening measure.",
          tone: value >= 18.5 && value < 25 ? "normal" : "review",
        };
      }
    }
  }

  let temperature: HealthComment = {
    key: "temperature",
    title: "Temperature",
    status: "Not measured",
    message: "No temperature was submitted for this check-up.",
    tone: "neutral",
  };
  const t = readings.temperature;
  if (completed.includes("temperature") && positive(t)) {
    if (t < 35)
      temperature = {
        ...temperature,
        status: "Very low reading · Check now",
        message:
          "Tell clinic staff now and confirm with a clinical thermometer. A confirmed body temperature below 35 °C needs urgent medical care; confusion or unusual drowsiness needs immediate help.",
        tone: "urgent",
      };
    else if (t < foreheadTemperatureReference.min)
      temperature = {
        ...temperature,
        status: "Low reading · Recheck",
        message:
          "This is below the forehead reference range used by this kiosk. Ask clinic staff to repeat it with a clinical thermometer; forehead placement can affect readings.",
        tone: "review",
      };
    else if (t <= foreheadTemperatureReference.max)
      temperature = {
        ...temperature,
        status: "Within forehead reference range",
        message:
          "This reading is within the kiosk's forehead reference range of 35.4–37.4 °C. Temperature varies by person and method; tell clinic staff if you feel unwell.",
        tone: "normal",
      };
    else if (t < foreheadTemperatureReference.fever)
      temperature = {
        ...temperature,
        status: "Above usual range · Recheck",
        message:
          "This reading is above the kiosk's forehead reference range but below the 38 °C fever threshold. Recheck with clinic staff, especially if you feel unwell.",
        tone: "review",
      };
    else
      temperature = {
        ...temperature,
        status: "High reading · Possible fever",
        message:
          "A reading of 38 °C or above can indicate fever. Ask clinic staff to confirm it with a clinical thermometer and review any symptoms.",
        tone: "review",
      };
  }

  // Adult AHA categories, reviewed 2026-11-15. Compare the estimate with a
  // reference category, never diagnose hypertension from this device/one reading.
  // https://www.heart.org/en/health-topics/high-blood-pressure/understanding-blood-pressure-readings
  // Low readings: https://www.nhlbi.nih.gov/health/low-blood-pressure
  const bp: HealthComment = {
    key: "bloodPressure",
    title: "Blood pressure",
    status: "Not measured",
    message: "No blood pressure result was submitted for this check-up.",
    tone: "neutral",
  };
  if (completed.includes("bloodPressure")) {
    // Select one complete source; never combine numbers from different attempts.
    const source = readings.bpPrototype ?? prototype ?? readings;
    const systolic = source.systolic,
      diastolic = source.diastolic;
    const algorithmFailed = "algorithmValid" in source && source.algorithmValid === false;
    const confirmation =
      " This is a screening estimate, not a diagnosis. Confirm with a validated blood-pressure monitor.";
    if (!positive(systolic) || !positive(diastolic) || systolic <= diastolic || algorithmFailed) {
      Object.assign(bp, {
        status: "No usable estimate",
        message:
          "A complete, usable blood-pressure pair is needed. Ask clinic staff to repeat the measurement with a validated monitor.",
        tone: "review",
      });
    } else if (systolic > 180 || diastolic > 120) {
      Object.assign(bp, {
        status: "Severely high reading · Check now",
        message:
          "Tell clinic staff immediately for a validated recheck. If you have chest pain, trouble breathing, weakness, vision changes or difficulty speaking, seek emergency help now." +
          confirmation,
        tone: "urgent",
      });
    } else if (age === null || !Number.isFinite(age) || age < 18) {
      Object.assign(bp, {
        status: "Clinic review needed",
        message:
          "These categories use adult reference ranges. Ask clinic staff to interpret this reading for your age." +
          confirmation,
        tone: "review",
      });
    } else {
      // Higher category wins, including when only diastolic is high. Keep
      // decimals intact so 129.9/79.9 is elevated, not Stage 1 after rounding.
      let status: string, message: string;
      let tone: HealthComment["tone"] = "review";
      if (systolic >= 140 || diastolic >= 90) {
        status = "Stage 2 hypertension range";
        message =
          "One or both numbers fall in the Stage 2 high-blood-pressure range. Arrange a prompt review with clinic staff.";
      } else if (systolic >= 130 || diastolic >= 80) {
        status = "Stage 1 hypertension range";
        message =
          "One or both numbers fall in the Stage 1 high-blood-pressure range. Ask clinic staff about repeat readings and follow-up.";
      } else if (systolic < 90 || diastolic < 60) {
        status = "Low reading · Recheck";
        message =
          "One or both numbers are below the adult reference range. Tell clinic staff, especially if you feel dizzy, faint or weak.";
      } else if (systolic >= 120) {
        status = "Elevated range";
        message =
          "Your systolic reading is elevated while your diastolic reading is below 80. Discuss repeat checks and heart-healthy habits with clinic staff.";
      } else {
        status = "Normal range";
        message = "Both numbers fall within the adult reference range used by this kiosk.";
        tone = "normal";
      }
      if ((systolic >= 130 || diastolic >= 80) && (systolic < 90 || diastolic < 60))
        message += " One number is also low; have the pair rechecked.";
      Object.assign(bp, { status, message: message + confirmation, tone });
    }
  }
  // Keep an urgent recheck visible first even on short kiosk screens.
  return [bmi, bp, temperature].sort(
    (a, b) => Number(b.tone === "urgent") - Number(a.tone === "urgent"),
  );
}
