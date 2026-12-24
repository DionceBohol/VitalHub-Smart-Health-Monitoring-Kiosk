import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { Activity, ArrowRight, RotateCcw } from "lucide-react";
import KioskLayout from "./KioskLayout";
import BackToMeasurements from "./BackToMeasurements";
import BloodPressureValue from "./BloodPressureValue";
import {
  bpPrototypeService,
  BpRetryReadyError,
  type BpPrototypeProgress,
  type BpPrototypeResult,
} from "../lib/bpPrototype";
import { beginBpPulse, clearBpPulse, saveBpPulse } from "../lib/bpPulseSession";
import { markMeasurementComplete, unmarkMeasurementComplete } from "../lib/checkupFlow";

const labels = {
  connecting: "Connecting to BP prototype…",
  waiting: "Ready",
  starting: "Starting BP prototype…",
  measuring: "Measurement running",
  inflating: "Inflating",
  holding: "Holding pressure",
  deflating: "Deflating and collecting signals",
  awaiting_release: "No reliable reading. Waiting for the cuff to fully deflate…",
};

export default function BloodPressurePrototype({ onContinue }: { onContinue: () => void }) {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BpPrototypeProgress>({
    state: "connecting",
    pressure: null,
  });
  const [result, setResult] = useState<BpPrototypeResult | null>(null);
  const [error, setError] = useState("");
  const [retryReady, setRetryReady] = useState(false);
  // Block router navigation (including browser Back) as well as the button.
  // Use the request ref so a click immediately after Start cannot leave.
  const blocker = useBlocker(() => request.current !== null);
  useEffect(() => {
    if (blocker.state === "blocked") blocker.reset();
  }, [blocker]);
  useEffect(() => {
    if (!busy) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!request.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [busy]);
  useEffect(() => {
    return () => {
      request.current?.abort();
    };
  }, []);
  const start = async () => {
    if (request.current) return;
    // Opening the page and going back preserves the previous reading. Only
    // starting a new attempt invalidates the BP estimate only.
    unmarkMeasurementComplete(sessionStorage, "bloodPressure");
    const pulseAttempt = beginBpPulse(sessionStorage);
    if (!bpPrototypeService) {
      setError("Set VITE_BP_WS_URL to the Pi BP service address and restart the web app.");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setRetryReady(false);
    setResult(null);
    setProgress({ state: "connecting", pressure: null });
    try {
      const reading = await bpPrototypeService.startMeasurement(controller.signal, setProgress);
      if (!controller.signal.aborted) {
        saveBpPulse(sessionStorage, pulseAttempt, reading);
        setResult(reading);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : "Unable to monitor the BP prototype.");
        setRetryReady(e instanceof BpRetryReadyError);
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const redo = () => {
    // Only reset a completed run. Starting again requires a separate click.
    if (busy || request.current || !result) return;
    clearBpPulse(sessionStorage);
    unmarkMeasurementComplete(sessionStorage, "bloodPressure");
    setResult(null);
    setError("");
    setProgress({ state: "connecting", pressure: null });
  };
  const leave = () => {
    if (busy || request.current) return;
    if (result) markMeasurementComplete(sessionStorage, "bloodPressure");
    onContinue();
  };
  const hasRawPressure = progress.pressure !== null;
  const hardwareFault =
    error.startsWith("BP prototype stopped:") || error.startsWith("BP result timed out");
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto grid h-full max-w-6xl grid-cols-2 gap-4">
        <section className="overflow-auto rounded-3xl bg-white p-6 shadow-xl">
          <BackToMeasurements onClick={leave} disabled={busy} />
          {busy && (
            <p className="mb-4 text-sm font-semibold text-amber-900">
              Please stay on this page until the measurement ends and the cuff has fully deflated.
            </p>
          )}
          <div className="flex items-center gap-3">
            <Activity className="h-8 w-8 text-amber-600" />
            <h1 className="text-2xl font-bold">Blood Pressure</h1>
          </div>
          <ol className="mt-4 space-y-3 text-sm text-slate-700">
            <li>
              <b>1.</b> Rest quietly for 5 minutes. Sit with your back supported, feet flat, and
              legs uncrossed.
            </li>
            <li>
              <b>2.</b> Position the cuff snugly around your bare upper arm, with its lower edge{" "}
              <strong>1–2 cm above the elbow crease</strong>.
            </li>
            <li>
              <b>3.</b> Position the tube down the inside of your arm toward your hand. Keep it
              straight and do not rest your arm on it.
            </li>
            <li>
              <b>4.</b> Rest your arm on a table with the cuff at heart level.
            </li>
            <li>
              <b>5.</b> When ready, tap Start Measurement. Stay still and do not talk.
            </li>
            <li>
              <b>6.</b> Wait for the cuff to fully deflate before removing it. Tell clinic staff
              immediately if it hurts or stays tight.
            </li>
          </ol>
          <figure className="mx-auto mt-5 w-full max-w-[280px]">
            {/* Display only the lower illustration from the supplied two-panel image. */}
            <div className="relative overflow-hidden" style={{ aspectRatio: "308 / 195" }}>
              <img
                src={`${import.meta.env.BASE_URL}images/bp-cuff-placement.png`}
                alt="Cuff placement: lower edge 1–2 cm above the elbow crease, with the tube running toward the hand."
                className="absolute bottom-0 left-0 h-auto w-full"
              />
            </div>
          </figure>
        </section>
        <section className="flex min-h-0 flex-col overflow-auto rounded-3xl bg-amber-50 p-6 shadow-xl">
          <div className="flex flex-1 flex-col justify-center py-3 text-center">
            {result ? (
              <>
                <p className="mt-2 text-5xl font-bold tabular-nums text-slate-600">
                  <BloodPressureValue systolic={result.systolic} diastolic={result.diastolic} />
                  <span className="mt-2 block text-lg font-medium">mmHg</span>
                </p>
                {(result.systolic === null || result.diastolic === null) && (
                  <p className="mt-2 text-sm text-amber-900">
                    The firmware could not estimate a complete BP pair.
                  </p>
                )}
                <p className="mt-3 text-sm text-slate-600">
                  Saved to your record when you submit your measurements.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-600">
                  {retryReady
                    ? "Confirmed cuff release pressure"
                    : error && hasRawPressure
                      ? "Last raw cuff pressure before the run stopped"
                      : "Live cuff pressure (not systolic/diastolic BP)"}
                </p>
                <p className="my-2 text-6xl font-bold tabular-nums text-amber-800">
                  {hasRawPressure ? progress.pressure!.toFixed(1) : "—"}
                  <span className="mt-2 block text-lg font-medium">mmHg</span>
                </p>
                {busy && (
                  <p role="status" className="text-sm font-semibold text-amber-900">
                    {labels[progress.state]}
                  </p>
                )}
                {error && hasRawPressure && (
                  <p className="text-xs text-slate-600">
                    Partial prototype data only — not a BP estimate.
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="mt-3 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
          {result ? (
            <div className="grid grid-cols-[1fr_2fr] gap-3">
              <button
                type="button"
                onClick={redo}
                disabled={busy}
                className="flex items-center justify-center gap-2 rounded-xl bg-slate-200 px-3 py-3 font-bold text-slate-800 disabled:opacity-50"
              >
                <RotateCcw className="h-4 w-4" /> Redo
              </button>
              <button
                type="button"
                onClick={leave}
                className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-3 py-3 font-bold text-white"
              >
                Back to measurements <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : retryReady ? (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={start}
                className="flex items-center justify-center gap-2 rounded-xl bg-amber-700 px-3 py-3 font-bold text-white"
              >
                <RotateCcw className="h-4 w-4" /> Try Again
              </button>
              <button
                type="button"
                onClick={leave}
                className="rounded-xl bg-blue-600 px-3 py-3 font-bold text-white"
              >
                Back to measurements
              </button>
            </div>
          ) : hardwareFault ? (
            <div className="space-y-2">
              <p className="text-center text-xs text-slate-600">
                No BP result was saved. Check the hardware and confirm full cuff release before
                restarting the BP service.
              </p>
              <button
                onClick={leave}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 font-bold text-white"
              >
                Back to measurements <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              disabled={busy}
              onClick={start}
              className="rounded-xl bg-amber-700 py-3 font-bold text-white disabled:bg-slate-400"
            >
              {busy ? "Measuring prototype…" : "Start Measurement"}
            </button>
          )}
        </section>
      </div>
    </KioskLayout>
  );
}
