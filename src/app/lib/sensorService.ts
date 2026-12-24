import type { PulseProgress, PulseReading, SensorReading } from "./hardwareApi";

type Sensor = "temperature" | "height" | "weight";
type SocketFactory = (url: string) => WebSocket;
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A fresh subscription per attempt. A broken connection fails the attempt;
 * retries create a new connection and never resume a previous patient's test. */
export class SensorService {
  private url: string;
  private socketFactory: SocketFactory;
  private now: () => number;
  constructor(
    url: string,
    socketFactory: SocketFactory = (url) => new WebSocket(url),
    now: () => number = () => performance.now(),
  ) {
    this.url = url;
    this.socketFactory = socketFactory;
    this.now = now;
  }

  takeMeasurement(sensor: Sensor, signal?: AbortSignal): Promise<SensorReading> {
    return this.request(sensor, signal) as Promise<SensorReading>;
  }

  takePulseMeasurement(
    signal: AbortSignal,
    onProgress?: (progress: PulseProgress) => void,
  ): Promise<PulseReading> {
    return this.request("pulse", signal, onProgress) as Promise<PulseReading>;
  }

  private request(
    sensor: Sensor | "pulse",
    signal?: AbortSignal,
    onProgress?: (progress: PulseProgress) => void,
  ): Promise<SensorReading | PulseReading> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Measurement cancelled", "AbortError"));
        return;
      }
      let socket: WebSocket | undefined;
      let finished = false;
      let streamId: string | null = null;
      let sequence = -1;
      let pulseId: number | null = null;
      let fingerDetected = false;
      let totalSeconds = 10;
      // Continuous firmware reports roughly once a second. The browser owns
      // this capture window, not the firmware's legacy measurement countdown.
      const captureMs = 10_000;
      const maxSampleAgeMs = 2_500;
      let captureStartedAt: number | null = null;
      let lastSampleAt = 0;
      let latestPair: PulseReading | null = null;
      let captureTimer: ReturnType<typeof setInterval> | undefined;
      const resetCapture = () => {
        clearInterval(captureTimer);
        captureTimer = undefined;
        captureStartedAt = null;
        latestPair = null;
      };
      const progress = (state: PulseProgress["state"], remainingSeconds: number | null = null) => {
        if (!finished && sensor === "pulse")
          onProgress?.({
            state,
            remainingSeconds,
            totalSeconds,
            liveReading:
              state === "capturing" && latestPair
                ? { heartRate: latestPair.heartRate, spo2: latestPair.spo2 }
                : undefined,
          });
      };
      const cleanup = () => {
        finished = true;
        clearTimeout(timeout);
        resetCapture();
        signal?.removeEventListener("abort", cancel);
        if (socket) {
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
          socket.close();
        }
      };
      const fail = (error: Error) => {
        if (finished) return;
        progress("error");
        cleanup();
        reject(error);
      };
      const succeed = (reading: SensorReading | PulseReading) => {
        progress("complete", 0);
        cleanup();
        resolve(reading);
      };
      const tickCapture = () => {
        if (finished || captureStartedAt === null || !latestPair) return;
        const now = this.now();
        if (now - lastSampleAt > maxSampleAgeMs) {
          resetCapture();
          progress("sensor_waiting");
          return;
        }
        const remaining = Math.max(0, Math.ceil((captureMs - (now - captureStartedAt)) / 1000));
        if (remaining === 0) succeed(latestPair);
        else progress("capturing", remaining);
      };
      const cancel = () => fail(new DOMException("Measurement cancelled", "AbortError"));
      const timeout = setTimeout(
        () =>
          fail(
            new Error(
              sensor === "pulse"
                ? fingerDetected
                  ? "Could not finish capturing BPM/SpO₂ within 45 seconds. Remove your finger, reposition it, and try again."
                  : "No new finger test arrived. Remove your finger, tap Try again, wait for the connection, then place it on the sensor."
                : `No fresh ${sensor} reading arrived from ESP32. Check the Pi sensor server.`,
            ),
          ),
        sensor === "pulse" ? 45_000 : 20_000,
      );
      signal?.addEventListener("abort", cancel, { once: true });
      progress("pending");
      try {
        socket = this.socketFactory(this.url);
      } catch {
        fail(
          new Error(`Could not open sensor WebSocket at ${this.url}. Check VITE_SENSOR_WS_URL.`),
        );
        return;
      }
      socket.onerror = () =>
        fail(
          new Error(
            `Cannot connect to ${this.url}. Start node server.js on the Pi. Use the Pi's IP when the browser is on another device.`,
          ),
        );
      socket.onclose = () =>
        fail(
          new Error(
            "Sensor WebSocket disconnected. Check the Pi server and USB connection, then retry.",
          ),
        );
      socket.onmessage = (message) => {
        if (finished) return;
        let packet;
        try {
          packet = JSON.parse(message.data);
        } catch {
          return;
        }
        if (!packet || packet.type !== "sensor_update") return;
        if (packet.protocol_version !== 2) {
          fail(
            new Error(
              "The Pi sensor server needs updating. Copy the updated sensor-server folder to the Pi and restart node server.js.",
            ),
          );
          return;
        }
        const event = packet.event;
        if (
          !event ||
          typeof event.kind !== "string" ||
          typeof packet.stream_id !== "string" ||
          !Number.isSafeInteger(packet.sequence)
        )
          return;
        if (streamId === null) {
          if (event.kind !== "snapshot") return;
          streamId = packet.stream_id;
          sequence = packet.sequence;
          if (packet.status === "disconnected") {
            fail(
              new Error(
                "ESP32 serial connection is unavailable on the Pi. Check USB and restart the Node service.",
              ),
            );
            return;
          }
          if (sensor === "pulse" && packet.status === "pulse_unavailable") {
            fail(
              new Error("ESP32 could not detect the MAX30102 sensor. Check its power and wiring."),
            );
            return;
          }
          progress(
            packet.status === "pulse_sensor_waiting"
              ? "sensor_waiting"
              : ["pulse_measuring", "pulse_collecting", "pulse_failed", "success"].includes(
                    packet.status,
                  )
                ? "remove_finger"
                : "waiting",
          );
          return; // Never capture the cached values in the connection snapshot.
        }
        if (packet.stream_id !== streamId || packet.sequence <= sequence) return;
        sequence = packet.sequence;
        if (event.kind === "snapshot") return;
        if (event.kind === "error") {
          fail(new Error(event.message || "ESP32 connection unavailable."));
          return;
        }
        const measuredAt = new Date().toISOString();
        if (sensor !== "pulse") {
          if (event.kind !== "measurement" || event.sensor !== sensor) return;
          const bounds = {
            temperature: [30, 43, "C"],
            height: [80, 230, "cm"],
            weight: [5, 250, "kg"],
          } as const;
          const [low, high, unit] = bounds[sensor];
          if (!finite(event.value) || event.value < low || event.value > high) {
            fail(
              new Error(
                `The ${sensor} reading is missing or outside the accepted sensor range. Please reposition and retry.`,
              ),
            );
            return;
          }
          succeed({ value: Math.round(event.value * 10) / 10, unit, samples: 1, measuredAt });
          return;
        }
        if (event.kind === "pulse_unavailable") {
          fail(new Error(event.message || "Finger sensor unavailable."));
          return;
        }
        if (event.kind === "pulse_ready") {
          resetCapture();
          pulseId = null;
          fingerDetected = false;
          progress("waiting");
          return;
        }
        if (event.kind === "pulse_sensor_waiting") {
          resetCapture();
          pulseId = null;
          fingerDetected = false;
          progress("sensor_waiting");
          return;
        }
        if (
          event.kind === "pulse_remove_finger" ||
          (["pulse_progress", "pulse_sample"].includes(event.kind) && pulseId === null)
        ) {
          resetCapture();
          progress("remove_finger");
          return;
        }
        if (event.kind === "pulse_failed" && pulseId === null) {
          progress("remove_finger");
          return;
        }
        if (event.kind === "pulse_started" && Number.isSafeInteger(event.pulse_id)) {
          resetCapture();
          pulseId = event.pulse_id;
          fingerDetected = false;
          totalSeconds = 10;
          progress("waiting");
          return;
        }
        if (pulseId === null || event.pulse_id !== pulseId) return;
        if (event.kind === "finger_detected") {
          fingerDetected = true;
          progress("detected");
        }
        if (
          event.kind === "pulse_progress" &&
          fingerDetected &&
          ["stabilizing", "collecting", "adjust_finger", "low_quality"].includes(event.stage)
        ) {
          resetCapture();
          progress(event.stage);
        }
        if (event.kind === "pulse_sample" && fingerDetected) {
          const bpm = event.heart_rate_bpm,
            spo2 = event.spo2_percent;
          if (!finite(bpm) || !finite(spo2) || bpm < 45 || bpm > 180 || spo2 < 70 || spo2 > 100) {
            resetCapture();
            progress("low_quality");
            return;
          }
          const now = this.now();
          if (captureStartedAt !== null && now - lastSampleAt > maxSampleAgeMs) resetCapture();
          latestPair = { heartRate: bpm, spo2, measuredAt };
          lastSampleAt = now;
          if (captureStartedAt === null) {
            captureStartedAt = now;
            captureTimer = setInterval(tickCapture, 250);
          }
          tickCapture();
        }
        if (
          event.kind === "pulse_countdown" &&
          fingerDetected &&
          Number.isInteger(event.remaining_seconds) &&
          event.remaining_seconds >= 0 &&
          event.remaining_seconds <= 15
        ) {
          totalSeconds = Math.max(totalSeconds, event.remaining_seconds);
          progress("measuring", event.remaining_seconds);
        }
        if (event.kind === "pulse_processing" && fingerDetected) progress("processing", 0);
        if (event.kind === "pulse_failed")
          fail(new Error(event.message || "Finger test failed. Remove your finger and retry."));
        if (event.kind === "pulse_complete" && fingerDetected) {
          const bpm = event.heart_rate_bpm,
            spo2 = event.spo2_percent;
          if (!finite(bpm) || !finite(spo2) || bpm < 45 || bpm > 180 || spo2 < 70 || spo2 > 100) {
            fail(
              new Error(
                "The finger sensor returned an incomplete or invalid result. Please retry.",
              ),
            );
            return;
          }
          succeed({ heartRate: bpm, spo2, measuredAt });
        }
      };
    });
  }
}

// NETWORK CHANGE: edit VITE_SENSOR_WS_URL in .env.local, then restart Vite.
// Browser on Pi with its sensor bridge: ws://127.0.0.1:8081 stays unchanged.
// Browser on laptop: ws://<current-pi-ip>:8081; find the Pi IP with hostname -I.
const wsUrl = (import.meta as any).env?.VITE_SENSOR_WS_URL?.trim();
export const sensorService = wsUrl ? new SensorService(wsUrl) : null;
