import type { PulseProgress } from "../lib/hardwareApi";
import MeasurementCountdown from "./MeasurementCountdown";

/** Finger detection follows ESP32; continuous capture has its own timed window. */
export default function PulseProgressIndicator({ progress }: { progress: PulseProgress }) {
  const detected = [
    "detected",
    "stabilizing",
    "collecting",
    "adjust_finger",
    "low_quality",
    "capturing",
    "measuring",
    "processing",
    "complete",
  ].includes(progress.state);
  const messages: Record<PulseProgress["state"], string> = {
    pending: "Connecting to the finger sensor service…",
    waiting: "Waiting for finger — place it on the sensor now.",
    remove_finger: "Remove your finger first, then place it back for a new test.",
    detected: "Finger detected — keep still while the sensor collects your readings…",
    stabilizing: "Keep still. The signal is stabilizing…",
    collecting: "Collecting your pulse waveform. Keep your finger in place…",
    capturing:
      "Keep still until the countdown ends. Your latest complete reading will be captured.",
    adjust_finger: "Adjust your fingertip gently over the sensor. The signal is saturated.",
    low_quality: "Signal quality is low. Keep still and cover the sensor with your fingertip.",
    sensor_waiting: "Waiting for sensor data. Remove your finger until prompted to place it again.",
    measuring: "Finger detected — measurement running. Keep still.",
    processing: "Checking the final result — keep your finger in place.",
    complete: "Measurement complete.",
    error: "The finger test could not finish.",
    unavailable:
      "Live status unavailable. Check the connection and restart the configured sensor service.",
  };
  return (
    <div
      role="status"
      aria-live="polite"
      className={`mt-3 w-full rounded-xl border p-3 text-center ${detected ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}
    >
      <p className="text-sm font-semibold">
        <span
          aria-hidden="true"
          className={`mr-2 inline-block h-2.5 w-2.5 rounded-full ${detected ? "bg-emerald-500" : "bg-amber-500"}`}
        />
        {messages[progress.state] ?? "Waiting for sensor status…"}
      </p>
      {progress.state === "measuring" && progress.remainingSeconds !== null && (
        <>
          <div className="mt-2">
            <MeasurementCountdown
              seconds={progress.remainingSeconds}
              totalSeconds={15}
              compact
              label="Live countdown from ESP32"
            />
          </div>
        </>
      )}
      {progress.state === "capturing" && progress.remainingSeconds !== null && (
        <MeasurementCountdown
          seconds={progress.remainingSeconds}
          totalSeconds={10}
          compact
          label="Capture time remaining"
        />
      )}
    </div>
  );
}
