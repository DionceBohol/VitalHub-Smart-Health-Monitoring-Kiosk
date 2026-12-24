import { sensorService } from "./sensorService";

export type SensorReading = {
  value: number;
  unit: "C" | "cm" | "kg";
  samples: number;
  measuredAt: string;
};

type SensorName = "temperature" | "height" | "weight";

// Automatically uses whatever IP or hostname accessed the frontend app
// Legacy Python service only: when VITE_SENSOR_WS_URL is configured, the
// WebSocket bridge is used instead. If using Python on a separate device,
// set VITE_HARDWARE_API_URL=http://<service-device-ip>:8080 in .env.local
// after a network change and restart Vite. Do not hard-code an IP here.
const host = typeof window !== "undefined" ? window.location.hostname : "localhost";
const envApiUrl = (import.meta as any).env?.VITE_HARDWARE_API_URL;
const HARDWARE_API = envApiUrl ?? `http://${host}:8080`;

export type PulseReading = { heartRate: number; spo2: number; measuredAt: string };
export type PulseProgress = {
  state:
    | "pending"
    | "waiting"
    | "remove_finger"
    | "detected"
    | "stabilizing"
    | "collecting"
    | "adjust_finger"
    | "low_quality"
    | "sensor_waiting"
    | "capturing"
    | "measuring"
    | "processing"
    | "complete"
    | "error"
    | "unavailable";
  remainingSeconds: number | null;
  totalSeconds?: number;
  liveReading?: { heartRate: number; spo2: number };
};

/** Wait for a new finger test and its final paired BPM/SpO2 packet. */
export async function takePulseMeasurement(
  signal: AbortSignal,
  onProgress?: (progress: PulseProgress) => void,
): Promise<PulseReading> {
  if (sensorService) return sensorService.takePulseMeasurement(signal, onProgress);
  // Correlation only: keep one attempt's progress separate from older tests.
  const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const url = `${HARDWARE_API}/api/measurements/pulse`;
  let stopped = false;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let pollController: AbortController | undefined;
  const stopPolling = () => {
    stopped = true;
    clearTimeout(pollTimer);
    pollController?.abort();
  };
  const poll = async () => {
    if (stopped || signal.aborted) return;
    pollController = new AbortController();
    const timeout = setTimeout(() => pollController?.abort(), 3000);
    try {
      const response = await fetch(`${url}/status?request_id=${requestId}`, {
        signal: pollController.signal,
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Progress unavailable");
      const progress = await response.json();
      if (!stopped && !signal.aborted && progress.requestId === requestId) onProgress?.(progress);
    } catch {
      if (!stopped && !signal.aborted)
        onProgress?.({ state: "unavailable", remainingSeconds: null });
    } finally {
      clearTimeout(timeout);
      if (!stopped && !signal.aborted) pollTimer = setTimeout(poll, 400);
    }
  };
  signal.addEventListener("abort", stopPolling, { once: true });
  if (onProgress && !signal.aborted) void poll();
  try {
    const response = await fetch(`${url}?request_id=${requestId}`, { method: "POST", signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? "The finger sensor did not return a reading.");
    if (
      !Number.isFinite(body.heartRate) ||
      !Number.isFinite(body.spo2) ||
      body.heartRate < 45 ||
      body.heartRate > 180 ||
      body.spo2 < 70 ||
      body.spo2 > 100
    ) {
      throw new Error("The finger sensor returned an incomplete or invalid result. Please retry.");
    }
    return body as PulseReading;
  } finally {
    stopPolling();
    signal.removeEventListener("abort", stopPolling);
  }
}

/** Requests a real reading from the Raspberry Pi hardware service. */
export async function takeMeasurement(
  sensor: SensorName,
  signal?: AbortSignal,
): Promise<SensorReading> {
  if (sensorService) return sensorService.takeMeasurement(sensor, signal);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, 20_000);
  try {
    const response = await fetch(`${HARDWARE_API}/api/measurements/${sensor}`, {
      method: "POST",
      // No request body is sent. Omitting Content-Type avoids an unnecessary
      // browser CORS preflight request between the kiosk and Pi service.
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok)
      throw new Error(body.error ?? `The ${sensor} sensor did not return a reading.`);
    return body as SensorReading;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", cancel);
  }
}
