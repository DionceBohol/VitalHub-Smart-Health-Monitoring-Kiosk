import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import {
  Activity,
  CheckCircle2,
  ClipboardList,
  Heart,
  Ruler,
  Thermometer,
  Weight,
} from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import BloodPressureValue from "../components/BloodPressureValue";
import { completedMeasurements, type MeasurementChoice } from "../lib/checkupFlow";
import { readBpPreview } from "../lib/bpPulseSession";
import { measurementCardReading } from "../lib/measurementCardReading";
import {
  type CheckupMeasurements,
  hasRecordedMeasurements,
  readMeasurementProgress,
  saveMeasurementProgress,
} from "../lib/measurementRecords";
import { storedBloodPressure } from "../lib/storedBloodPressure";
import { readingRange } from "../lib/readingRange";

const choices: Array<{
  key: MeasurementChoice;
  title: string;
  description: string;
  route: string;
  Icon: typeof Activity;
  tone: string;
}> = [
  {
    key: "bloodPressure",
    title: "Blood pressure",
    description: "Use the separate BP prototype.",
    route: "/blood-pressure",
    Icon: Activity,
    tone: "amber",
  },
  {
    key: "temperature",
    title: "Temperature",
    description: "Use the forehead temperature sensor.",
    route: "/temperature",
    Icon: Thermometer,
    tone: "orange",
  },
  {
    key: "heartRate",
    title: "Heart rate & SpO₂",
    description: "Place your finger on the heart rate and oxygen sensor.",
    route: "/heart-rate",
    Icon: Heart,
    tone: "rose",
  },
  {
    key: "weight",
    title: "Weight",
    description: "Stand still on the scale.",
    route: "/weight",
    Icon: Weight,
    tone: "teal",
  },
  {
    key: "height",
    title: "Height",
    description: "Stand straight below the sensor.",
    route: "/height",
    Icon: Ruler,
    tone: "violet",
  },
];

export default function MeasurementSelection() {
  const navigate = useNavigate();
  const [completed, setCompleted] = useState<MeasurementChoice[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      setCompleted(completedMeasurements(sessionStorage));
    } catch {
      navigate("/verify", { replace: true });
    }
  }, [navigate]);

  const prototype = useMemo(() => readBpPreview(sessionStorage), []);
  const readings = useMemo(() => readMeasurementProgress(), []);
  const captured = choices.filter(({ key }) =>
    measurementCardReading(key, completed, readings, prototype),
  );
  const canSubmit = captured.length > 0;
  const submit = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const recorded = readMeasurementProgress();
      const bpUpdate: CheckupMeasurements = {};
      if (completed.includes("bloodPressure")) {
        bpUpdate.bpPrototype = storedBloodPressure(readBpPreview(sessionStorage));
      } else if (Object.hasOwn(recorded, "bpPrototype")) {
        // After a redo, explicitly clear the old pair. Omit the field if BP was never taken.
        bpUpdate.bpPrototype = null;
      }
      if (hasRecordedMeasurements({ ...recorded, ...bpUpdate })) {
        await saveMeasurementProgress(bpUpdate, true);
      }
      navigate("/results");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Unable to submit these measurements.");
      setSubmitting(false);
    }
  };

  return (
    <KioskLayout background="muted-blue">
      <div className="measurement-selection mx-auto flex h-full min-h-0 max-w-6xl flex-col rounded-3xl bg-white p-6 shadow-xl">
        <div className="measurement-selection-header flex shrink-0 items-center gap-3">
          <div className="rounded-2xl bg-blue-100 p-3 text-blue-600">
            <ClipboardList className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Choose a measurement</h1>
            <p className="mt-1 text-slate-600">
              Choose any measurement, in any order. Completed cards are marked below.
            </p>
          </div>
        </div>
        <div className="measurement-selection-grid">
          {choices.map(({ key, title, description, route, Icon, tone }) => {
            const reading = measurementCardReading(key, completed, readings, prototype);
            const isDone = reading !== null;
            return (
              <button
                key={key}
                onClick={() => navigate(route)}
                className={`measurement-selection-card group flex min-w-0 flex-col rounded-2xl border p-5 text-left shadow-sm transition hover:shadow-md focus:outline-none focus:ring-4 focus:ring-blue-200 measurement-choice-${tone}`}
              >
                <div className="measurement-selection-card-top">
                  <div className="measurement-selection-icon flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/70 shadow-sm">
                    <Icon className="h-7 w-7" />
                  </div>
                  {isDone ? (
                    <span
                      className="measurement-selection-status bg-blue-600 text-white"
                      aria-label="Measurement completed"
                    >
                      <CheckCircle2 aria-hidden="true" className="h-7 w-7 shrink-0" />
                    </span>
                  ) : null}
                </div>
                <h2 className="mt-4 text-xl font-bold text-slate-900">{title}</h2>
                {reading ? (
                  <div className="measurement-selection-reading mt-2 text-slate-900">
                    <p className="text-2xl font-bold">
                      {key === "bloodPressure" ? (
                        <>
                          <BloodPressureValue
                            systolic={prototype?.systolic}
                            diastolic={prototype?.diastolic}
                          />{" "}
                          <span className="text-slate-600">mmHg</span>
                        </>
                      ) : key === "heartRate" ? (
                        <>
                          <span
                            className={readingRange("heartRate", readings.heartRate).className}
                            title={readingRange("heartRate", readings.heartRate).label}
                          >
                            {readings.heartRate} BPM
                          </span>
                          {" · "}
                          <span
                            className={readingRange("spo2", readings.spo2).className}
                            title={readingRange("spo2", readings.spo2).label}
                          >
                            {readings.spo2}% SpO₂
                          </span>
                        </>
                      ) : (
                        <span
                          className={
                            key === "temperature"
                              ? readingRange("temperature", readings.temperature).className
                              : key === "height" || key === "weight"
                                ? "text-blue-700"
                                : "text-slate-900"
                          }
                        >
                          {reading.value}
                        </span>
                      )}
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 max-w-[16rem] leading-relaxed text-slate-700">{description}</p>
                )}
                <span className="measurement-selection-action mt-auto pt-4 text-sm font-semibold text-slate-700">
                  {isDone ? "Take again" : "Select measurement"}
                </span>
              </button>
            );
          })}
        </div>
        <div className="measurement-selection-footer flex shrink-0 items-center justify-between gap-4 rounded-2xl bg-slate-50 p-4">
          <p className="text-sm text-slate-600">
            {captured.length
              ? `${captured.length} measurement${captured.length === 1 ? "" : "s"} recorded. You can submit now or take another measurement.`
              : "Select and complete at least one available measurement to submit."}
          </p>
          <button
            onClick={submit}
            disabled={!canSubmit || submitting}
            className="shrink-0 rounded-xl bg-blue-600 px-6 py-3 font-bold text-white disabled:bg-slate-300"
          >
            {submitting ? "Submitting…" : "Submit measurements"}
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-2 text-center text-sm font-semibold text-red-700">
            {error}
          </p>
        )}
      </div>
    </KioskLayout>
  );
}
