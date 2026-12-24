import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, Heart, RotateCcw } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import BackToMeasurements from "../components/BackToMeasurements";
import PulseMeasurementProgress from "../components/PulseMeasurementProgress";
import { takePulseMeasurement, type PulseProgress, type PulseReading } from "../lib/hardwareApi";
import { saveMeasurementProgress } from "../lib/measurementRecords";
import { markMeasurementComplete } from "../lib/checkupFlow";
import { readingRange } from "../lib/readingRange";

export default function BloodPressureHeartRate() {
  const navigate = useNavigate();
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [reading, setReading] = useState<PulseReading | null>(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<PulseProgress>({
    state: "pending",
    remainingSeconds: null,
  });
  const displayedReading = reading ?? (busy ? progress.liveReading : undefined);
  const heartRateRange = readingRange("heartRate", displayedReading?.heartRate);
  const oxygenRange = readingRange("spo2", displayedReading?.spo2);
  const start = useCallback(async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setReading(null);
    setError("");
    setBusy(true);
    setProgress({ state: "pending", remainingSeconds: null });
    try {
      const result = await takePulseMeasurement(controller.signal, setProgress);
      if (!controller.signal.aborted) setReading(result);
    } catch (issue) {
      if (!controller.signal.aborted)
        setError(issue instanceof Error ? issue.message : "Unable to read the finger sensor.");
    } finally {
      if (request.current === controller) request.current = null;
      if (mounted.current && !controller.signal.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    // Subscribe immediately; finger placement starts the firmware's measurement.
    void start();
    return () => {
      mounted.current = false;
      request.current?.abort();
      request.current = null;
    };
  }, [start]);
  const leave = async () => {
    if (saving) return;
    request.current?.abort();
    if (reading) {
      setSaving(true);
      setError("");
      try {
        await saveMeasurementProgress({ heartRate: reading.heartRate, spo2: reading.spo2 });
        if (!mounted.current) return;
        markMeasurementComplete(sessionStorage, "heartRate");
      } catch (issue) {
        if (mounted.current) {
          setError(issue instanceof Error ? issue.message : "Unable to save readings.");
          setSaving(false);
        }
        return;
      }
    }
    navigate("/measurements");
  };
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto grid h-full max-w-6xl grid-cols-2 gap-4">
        <section className="flex min-h-0 flex-col overflow-auto rounded-3xl bg-white p-6 shadow-xl">
          <BackToMeasurements onClick={leave} />
          <div className="flex items-center gap-3">
            <Heart className="h-8 w-8 text-rose-600" />
            <h1 className="text-3xl font-bold">Heart Rate &amp; SpO₂</h1>
          </div>
          <ol className="mt-6 space-y-4 text-lg text-slate-700">
            <li>
              <b>1.</b> Sit down comfortably and rest your hand on the table.
            </li>
            <li>
              <b>2.</b> Place your fingertip over the sensor to begin.
            </li>
            <li>
              <b>3.</b> Stay seated and keep your hand still. After the first complete reading, a
              10-second countdown begins. Your latest complete reading will be captured at the end.
            </li>
            <li>
              <b>4.</b> Remove your finger when the results appear, then tap Continue.
            </li>
          </ol>
          <p className="mt-5 text-sm text-slate-600">
            For another attempt, remove your finger before placing it again.
          </p>
          <p className="mt-2 text-sm text-slate-600">
            If the signal is lost, the countdown restarts when complete readings return.
          </p>
          <figure className="relative mt-4 min-h-[140px] flex-1">
            <img
              src={`${import.meta.env.BASE_URL}images/fingertip-sensor.png`}
              alt="Hand with a fingertip sensor for heart rate and oxygen level measurement."
              className="absolute inset-0 h-full w-full object-contain"
            />
          </figure>
        </section>
        <section
          aria-label="Heart rate and oxygen measurement"
          className="pulse-reading-panel rounded-3xl bg-rose-50 shadow-xl"
        >
          <h2 className="text-center font-semibold text-rose-700">Heart rate &amp; oxygen level</h2>
          <div className="pulse-reading-body">
            {busy && <PulseMeasurementProgress progress={progress} />}
            <div
              className="pulse-values grid grid-cols-2 gap-3"
              aria-label={busy ? "Live readings" : "Captured readings"}
            >
              <div className="pulse-value-card rounded-2xl bg-white text-center shadow-sm">
                <p className="font-semibold text-slate-700">Heart rate</p>
                <p className={`pulse-value font-bold ${heartRateRange.className}`}>
                  {displayedReading?.heartRate ?? "—"}
                </p>
                <p className="pulse-unit text-slate-600">BPM</p>
                <p className={`pulse-range ${heartRateRange.className}`}>{heartRateRange.label}</p>
              </div>
              <div className="pulse-value-card rounded-2xl bg-white text-center shadow-sm">
                <p className="font-semibold text-slate-700">Oxygen level</p>
                <p className={`pulse-value font-bold ${oxygenRange.className}`}>
                  {displayedReading?.spo2 ?? "—"}
                </p>
                <p className="pulse-unit text-slate-600">SpO₂ %</p>
                <p className={`pulse-range ${oxygenRange.className}`}>{oxygenRange.label}</p>
              </div>
            </div>
            {reading && (
              <p role="status" className="text-center text-sm font-semibold text-emerald-700">
                Reading captured. Remove your finger, then Continue.
              </p>
            )}
            {error && (
              <p role="alert" className="text-center text-sm font-semibold text-red-700">
                {error}
              </p>
            )}
          </div>
          {reading ? (
            <div className="grid shrink-0 grid-cols-2 gap-3">
              <button
                disabled={saving}
                onClick={start}
                className="flex items-center justify-center gap-2 rounded-2xl bg-slate-200 py-3 font-bold text-slate-800 disabled:opacity-50"
              >
                <RotateCcw className="h-5 w-5" /> Redo
              </button>
              <button
                disabled={saving}
                onClick={leave}
                className="flex items-center justify-center gap-2 rounded-2xl bg-blue-600 py-3 font-bold text-white disabled:opacity-50"
              >
                {saving ? "Saving…" : "Continue"} <ArrowRight className="h-5 w-5" />
              </button>
            </div>
          ) : error && !busy ? (
            <button
              onClick={start}
              className="shrink-0 rounded-2xl bg-emerald-600 py-3 text-lg font-bold text-white"
            >
              Try again
            </button>
          ) : null}
        </section>
      </div>
    </KioskLayout>
  );
}
