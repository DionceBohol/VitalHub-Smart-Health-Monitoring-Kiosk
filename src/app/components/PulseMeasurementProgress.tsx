import { CheckCircle2, HeartPulse } from "lucide-react";
import type { PulseProgress } from "../lib/hardwareApi";

const labels: Record<PulseProgress["state"], string> = {
  pending: "Connecting to the finger sensor…",
  waiting: "Place your finger on the sensor to begin.",
  remove_finger: "Remove your finger, then place it again for a new reading.",
  detected: "Finger detected. Keep still…",
  stabilizing: "Keep still. Your signal is stabilizing…",
  collecting: "Collecting your pulse waveform…",
  capturing: "Keep still until the countdown ends.",
  adjust_finger: "Adjust your fingertip gently over the sensor.",
  low_quality: "Signal not clear yet. Cover the sensor and keep still.",
  sensor_waiting: "Waiting for sensor data. Remove your finger until prompted to place it again.",
  measuring: "Keep still until the countdown ends.",
  processing: "Processing your readings…",
  complete: "Measurement complete. You may remove your finger.",
  error: "Measurement could not be completed.",
  unavailable: "Waiting for sensor progress…",
};

export default function PulseMeasurementProgress({ progress }: { progress: PulseProgress }) {
  // Detection and the first countdown often arrive together. Keep this visible
  // throughout acquisition instead of briefly flashing between serial packets.
  const acquiring = ["stabilizing", "collecting", "adjust_finger", "low_quality"].includes(
    progress.state,
  );
  const fingerDetected =
    acquiring || ["detected", "capturing", "measuring", "processing"].includes(progress.state);
  const timed =
    ["capturing", "measuring"].includes(progress.state) && progress.remainingSeconds !== null;
  const animate = fingerDetected && !["adjust_finger", "low_quality"].includes(progress.state);
  return (
    <div className="pulse-progress text-center text-rose-700">
      {/* A compact timer above the heart leaves room for both readings. */}
      <div className="pulse-progress-timer" role="status" aria-live="polite">
        {timed ? (
          <p aria-label={`${progress.remainingSeconds} seconds remaining`}>
            <span className="sr-only">
              {progress.state === "capturing" ? "Capture time remaining" : "Seconds remaining"}
              :{" "}
            </span>
            <strong className="tabular-nums">{progress.remainingSeconds}</strong>
            <span> seconds remaining</span>
          </p>
        ) : (
          <p>{fingerDetected ? "Finding a clear signal" : "Ready when you are"}</p>
        )}
      </div>
      {/* Decorative activity animation, not a measured heartbeat or ECG trace. */}
      <div className="pulse-heart-stage" aria-hidden="true">
        <HeartPulse
          className={`pulse-heart ${animate ? "pulse-heart-active" : ""}`}
          strokeWidth={1}
        />
      </div>
      {fingerDetected && (
        <div className="pulse-detection text-emerald-700">
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Finger detected
        </div>
      )}
      <p role="status" className="pulse-progress-guidance">
        {labels[progress.state]}
      </p>
    </div>
  );
}
