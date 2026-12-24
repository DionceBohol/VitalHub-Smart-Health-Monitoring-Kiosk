import { useState } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, CheckCircle2, Ruler, RotateCcw, Weight } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import BackToMeasurements from "../components/BackToMeasurements";
import MeasurementCountdown from "../components/MeasurementCountdown";
import { useCountdownMeasurement } from "../lib/useCountdownMeasurement";
import { takeMeasurement } from "../lib/hardwareApi";
import { saveMeasurementProgress } from "../lib/measurementRecords";
import { markMeasurementComplete } from "../lib/checkupFlow";

type BodyMeasurementKind = "height" | "weight";

const content = {
  height: {
    title: "Height",
    unit: "cm",
    Icon: Ruler,
    steps: [
      "Remove shoes and headwear",
      "Stand straight below the sensor",
      "Keep heels together",
      "Look straight ahead",
    ],
  },
  weight: {
    title: "Weight",
    unit: "kg",
    Icon: Weight,
    steps: [
      "Remove heavy items from pockets",
      "Step into the scale center",
      "Stand evenly on both feet",
      "Remain still during reading",
    ],
  },
} as const;

function BodyMeasurement({ kind }: { kind: BodyMeasurementKind }) {
  const navigate = useNavigate();
  const [value, setValue] = useState<number | null>(null);
  const { busy, seconds, error, setError, run } = useCountdownMeasurement();
  const { title, unit, Icon, steps } = content[kind];
  const heightInches =
    kind === "height" && value !== null && Number.isFinite(value) && value > 0
      ? Math.round(value / 2.54)
      : null;
  const start = async () => {
    const reading = await run((signal) => takeMeasurement(kind, signal));
    if (reading) setValue(reading.value);
  };
  const finish = async () => {
    if (value === null) return;
    try {
      await saveMeasurementProgress({ [kind]: value });
      markMeasurementComplete(sessionStorage, kind);
      navigate("/measurements");
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : `Unable to save ${title.toLowerCase()}.`);
    }
  };
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto grid h-full max-w-6xl grid-cols-2 gap-4">
        <section className="flex min-h-0 flex-col overflow-y-auto rounded-3xl bg-white p-7 shadow-xl">
          <BackToMeasurements
            onClick={() => {
              value !== null ? finish() : navigate("/measurements");
            }}
          />
          <div className="flex items-center gap-3">
            <Icon className="h-8 w-8 text-blue-600" />
            <div>
              <h1 className="text-3xl font-bold">{title} Measurement</h1>
              <p className="text-slate-500">Follow these instructions</p>
            </div>
          </div>
          <ol className="mt-8 space-y-5 text-lg text-slate-700">
            {steps.map((step, index) => (
              <li key={step}>
                <b className="text-blue-600">{index + 1}.</b> {step}
              </li>
            ))}
          </ol>
          {kind === "height" && (
            <figure className="relative mt-4 min-h-[140px] flex-1">
              <img
                src={`${import.meta.env.BASE_URL}images/height-measurement-kiosk.png`}
                alt="Person standing upright beneath the overhead height sensor at the kiosk."
                className="absolute inset-0 h-full w-full object-contain"
              />
            </figure>
          )}
        </section>
        <section className="flex min-h-0 flex-col overflow-y-auto rounded-3xl bg-blue-50 p-7 shadow-xl">
          <p className="text-center font-semibold text-blue-700">{title} result</p>
          <div className="flex flex-1 flex-col items-center justify-center">
            {busy ? (
              <div className="text-blue-600">
                {seconds !== null ? (
                  <MeasurementCountdown
                    seconds={seconds}
                    totalSeconds={3}
                    label="Hold still — preparing to read"
                  />
                ) : (
                  <p role="status" className="text-lg font-semibold">
                    Reading sensor… Keep still.
                  </p>
                )}
              </div>
            ) : (
              <>
                <p className="text-8xl font-bold text-blue-600">{value ?? "--.-"}</p>
                <p className="mt-2 text-2xl text-slate-500">{unit}</p>
                {heightInches !== null && (
                  <p
                    className="mt-3 text-2xl font-semibold tabular-nums text-blue-600"
                    aria-label={`${Math.floor(heightInches / 12)} feet ${heightInches % 12} inches`}
                  >
                    ≈ {Math.floor(heightInches / 12)}′ {heightInches % 12}″
                  </p>
                )}
              </>
            )}
            {value !== null && <CheckCircle2 className="mt-5 h-10 w-10 text-emerald-500" />}
            {error && (
              <p className="mt-4 text-center text-sm font-semibold text-red-600">{error}</p>
            )}
          </div>
          {value === null ? (
            <button
              disabled={busy}
              onClick={start}
              className="rounded-2xl bg-emerald-600 py-4 text-lg font-bold text-white disabled:bg-slate-400"
            >
              {busy ? "Measuring…" : "Start Measurement"}
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => {
                  setValue(null);
                  setError(null);
                }}
                className="flex items-center justify-center gap-2 rounded-2xl bg-slate-200 py-4 font-bold"
              >
                <RotateCcw className="h-5 w-5" /> Redo
              </button>
              <button
                onClick={finish}
                className="flex items-center justify-center gap-2 rounded-2xl bg-blue-600 py-4 font-bold text-white"
              >
                Back to measurements <ArrowRight className="h-5 w-5" />
              </button>
            </div>
          )}
        </section>
      </div>
    </KioskLayout>
  );
}

export function HeightMeasurement() {
  return <BodyMeasurement kind="height" />;
}
export function WeightMeasurement() {
  return <BodyMeasurement kind="weight" />;
}
export default function HeightWeightMeasurement() {
  return <WeightMeasurement />;
}
