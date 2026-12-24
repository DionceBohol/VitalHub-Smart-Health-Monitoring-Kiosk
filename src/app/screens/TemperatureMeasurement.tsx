import { useState } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, CheckCircle2, RotateCcw, Thermometer } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import BackToMeasurements from "../components/BackToMeasurements";
import MeasurementCountdown from "../components/MeasurementCountdown";
import { useCountdownMeasurement } from "../lib/useCountdownMeasurement";
import { takeMeasurement } from "../lib/hardwareApi";
import { saveMeasurementProgress } from "../lib/measurementRecords";
import { markMeasurementComplete } from "../lib/checkupFlow";
import { readingRange } from "../lib/readingRange";

export default function TemperatureMeasurement() {
  const navigate = useNavigate();
  const [temperature, setTemperature] = useState<number | null>(null);
  const { busy: isMeasuring, seconds, error, setError, run } = useCountdownMeasurement();
  const range = readingRange("temperature", temperature);
  const start = async () => {
    const reading = await run((signal) => takeMeasurement("temperature", signal));
    if (reading) setTemperature(reading.value);
  };
  const next = async () => {
    try {
      await saveMeasurementProgress({ temperature });
      markMeasurementComplete(sessionStorage, "temperature");
      navigate("/measurements");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save temperature.");
    }
  };
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto grid h-full max-w-6xl grid-cols-2 gap-4">
        <section className="flex min-h-0 flex-col overflow-y-auto rounded-3xl bg-white p-7 shadow-xl">
          <BackToMeasurements
            onClick={() => {
              temperature !== null ? next() : navigate("/measurements");
            }}
          />
          <div className="flex items-center gap-3">
            <Thermometer className="h-8 w-8 text-orange-600" />
            <div>
              <h1 className="text-3xl font-bold">Body Temperature</h1>
              <p className="text-slate-500">Follow these steps for an accurate reading</p>
            </div>
          </div>
          <ol className="mt-8 space-y-5 text-lg text-slate-700">
            <li>
              <b className="text-orange-600">1.</b> Pick up the temperature sensor.
            </li>
            <li>
              <b className="text-orange-600">2.</b> Position the sensor at the center of your
              forehead.
            </li>
            <li>
              <b className="text-orange-600">3.</b> Press Start Measurement when ready.
            </li>
            <li>
              <b className="text-orange-600">4.</b> Hold the sensor steady until your result
              appears.
            </li>
          </ol>
          <figure className="relative mt-4 min-h-[140px] flex-1">
            <img
              src={`${import.meta.env.BASE_URL}images/forehead-temperature.png`}
              alt="Person holding a temperature sensor at the center of their forehead."
              className="absolute inset-0 h-full w-full object-contain"
            />
          </figure>
        </section>
        <section className="flex min-h-0 flex-col overflow-y-auto rounded-3xl bg-orange-50 p-7 shadow-xl">
          <p className="text-center font-semibold text-orange-700">Temperature result</p>
          <div className="flex flex-1 flex-col items-center justify-center">
            {isMeasuring ? (
              <div className="text-orange-600">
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
                <p className={`text-8xl font-bold ${range.className}`}>{temperature ?? "--.-"}</p>
                <p className="mt-2 text-2xl text-slate-500">°C</p>
                <p className={`mt-3 text-sm font-semibold ${range.className}`}>{range.label}</p>
              </>
            )}
            {temperature !== null && (
              <CheckCircle2
                aria-label="Measurement complete"
                className="mt-5 h-10 w-10 text-slate-500"
              />
            )}
            {error && (
              <p className="mt-4 text-center text-sm font-semibold text-red-600">{error}</p>
            )}
          </div>
          {temperature === null ? (
            <button
              onClick={start}
              disabled={isMeasuring}
              className="rounded-2xl bg-emerald-600 py-4 text-lg font-bold text-white disabled:bg-slate-400"
            >
              {isMeasuring ? "Measuring…" : "Start Measurement"}
            </button>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => {
                  setTemperature(null);
                  setError(null);
                }}
                className="flex items-center justify-center gap-2 rounded-2xl bg-slate-200 py-4 font-bold text-slate-700"
              >
                <RotateCcw className="h-5 w-5" /> Redo
              </button>
              <button
                onClick={next}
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
