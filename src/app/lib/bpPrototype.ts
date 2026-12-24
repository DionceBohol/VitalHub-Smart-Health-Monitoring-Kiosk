import { resolveBpUrl } from "./bpConnection.ts";

export type BpPrototypeResult = {
  systolic: number | null;
  diastolic: number | null;
  map: number | null;
  pulse: number | null;
  valid: false;
  demoOnly: true;
  reason: string;
  algorithmValid?: boolean | null;
};
export type BpPrototypeProgress = {
  state:
    | "connecting"
    | "waiting"
    | "starting"
    | "measuring"
    | "inflating"
    | "holding"
    | "deflating"
    | "awaiting_release";
  pressure: number | null;
};
const nullableNumber = (value: unknown) =>
  value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0);
export class BpRetryReadyError extends Error {
  constructor(reason?: string) {
    super(
      reason === "deflation_timeout"
        ? "Deflation took too long, so this attempt has no BP result. Cuff release is now confirmed. Ask clinic staff to check the cuff and tubing before tapping Try Again."
        : "No reliable BP reading was obtained. The cuff has been released. Check cuff placement, then tap Try Again.",
    );
  }
}

/** Starts one clearly labeled prototype run after the configured kiosk connects. */
export class BpPrototypeService {
  private url: string;
  private socketFactory: (url: string) => WebSocket;
  constructor(
    url: string,
    socketFactory: (url: string) => WebSocket = (url) => new WebSocket(url),
  ) {
    this.url = url;
    this.socketFactory = socketFactory;
  }

  startMeasurement(
    signal: AbortSignal,
    onProgress: (progress: BpPrototypeProgress) => void,
  ): Promise<BpPrototypeResult> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Monitor closed", "AbortError"));
        return;
      }
      let socket: WebSocket | undefined;
      let finished = false;
      let stream: string | null = null;
      let sequence = -1;
      let run: number | null = null;
      let started = false;
      let awaitingRelease = false;
      let retryReason: string | undefined;
      let state: BpPrototypeProgress["state"] = "connecting";
      let pressure: number | null = null;
      let timer: ReturnType<typeof setTimeout>;
      const cleanup = () => {
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        if (socket) {
          socket.onmessage = socket.onerror = socket.onclose = null;
          socket.close();
        }
      };
      const fail = (error: Error) => {
        if (!finished) {
          cleanup();
          reject(error);
        }
      };
      const cancel = () =>
        fail(new DOMException("Monitor closed; this does not stop the BP hardware", "AbortError"));
      const deadline = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(
          () =>
            fail(
              new Error(
                "BP result timed out. This does not stop the hardware. Check the BP service terminal and bench setup before reconnecting.",
              ),
            ),
          ms,
        );
      };
      deadline(10_000);
      signal.addEventListener("abort", cancel, { once: true });
      onProgress({ state, pressure });
      try {
        socket = this.socketFactory(this.url);
      } catch {
        fail(new Error("Invalid BP monitor address. Check VITE_BP_WS_URL."));
        return;
      }
      socket.onerror = () =>
        fail(
          new Error(
            `Cannot connect to BP monitor at ${this.url}. Start the BP service on the Pi and check its allowed web address.`,
          ),
        );
      socket.onclose = () =>
        fail(
          new Error(
            "BP monitor disconnected. This does not stop the hardware. Check the Pi and bench setup.",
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
        if (
          packet?.type !== "bp_prototype" ||
          packet.protocol_version !== 1 ||
          typeof packet.stream_id !== "string" ||
          !Number.isSafeInteger(packet.sequence) ||
          !packet.event
        )
          return;
        const event = packet.event;
        if (stream === null) {
          if (event.kind !== "snapshot") return;
          if (packet.active) {
            fail(
              new Error(
                "A BP bench run is already active. Wait for it to finish before connecting for a new test.",
              ),
            );
            return;
          }
          if (!packet.ready) {
            fail(
              new Error(
                typeof event.message === "string" && event.message
                  ? event.message
                  : "BP board is not ready. Check its serial port and the BP service terminal.",
              ),
            );
            return;
          }
          stream = packet.stream_id;
          sequence = packet.sequence;
          state = "starting";
          onProgress({ state, pressure });
          deadline(125_000);
          socket?.send(JSON.stringify({ type: "start_bp_prototype" }));
          return;
        }
        if (packet.stream_id !== stream || packet.sequence <= sequence) return;
        sequence = packet.sequence;
        if (event.kind === "error") {
          if (event.awaiting_release === true && run !== null && event.run_id === run) {
            if (!awaitingRelease) {
              retryReason = event.reason;
              deadline(retryReason === "deflation_timeout" ? 35_000 : 20_000);
            }
            awaitingRelease = true;
            state = "awaiting_release";
            pressure = null;
            onProgress({ state, pressure });
            return;
          }
          fail(new Error(event.message || "BP prototype failed."));
          return;
        }
        if (event.kind === "pending" && run === null && Number.isSafeInteger(event.run_id)) {
          run = event.run_id;
          state = "starting";
          onProgress({ state, pressure });
          deadline(125_000);
          return;
        }
        if (run === null || run !== event.run_id) return;
        if (awaitingRelease) {
          if (
            event.kind === "retry_ready" &&
            packet.ready === true &&
            packet.active === false &&
            typeof event.pressure_mmhg === "number" &&
            Number.isFinite(event.pressure_mmhg) &&
            Math.abs(event.pressure_mmhg) <= 2
          ) {
            pressure = event.pressure_mmhg;
            onProgress({ state, pressure });
            fail(new BpRetryReadyError(retryReason));
          }
          return;
        }
        if (event.kind === "started") {
          started = true;
          state = "measuring";
          onProgress({ state, pressure });
        }
        if (!started) return;
        if (event.kind === "stage" && ["inflating", "holding", "deflating"].includes(event.stage)) {
          state = event.stage;
          onProgress({ state, pressure });
        }
        if (
          event.kind === "pressure" &&
          typeof event.pressure_mmhg === "number" &&
          Number.isFinite(event.pressure_mmhg) &&
          event.pressure_mmhg >= 0
        ) {
          pressure = event.pressure_mmhg;
          onProgress({ state, pressure });
        }
        if (event.kind === "complete") {
          const result = event.result;
          if (
            !result ||
            result.valid !== false ||
            result.demoOnly !== true ||
            ![result.systolic, result.diastolic, result.map, result.pulse].every(nullableNumber)
          ) {
            fail(
              new Error("Unexpected prototype result. It will not be stored as a patient reading."),
            );
            return;
          }
          if (
            result.algorithmValid === false ||
            [result.systolic, result.diastolic, result.pulse].some(
              (value) => value === null || value <= 0,
            )
          ) {
            fail(
              new Error(
                "BP prototype stopped: Measurement failed. Check the cuff and tubing. Try again only after full deflation and an equipment check.",
              ),
            );
            return;
          }
          cleanup();
          resolve({
            systolic: result.systolic,
            diastolic: result.diastolic,
            map: result.map,
            pulse: result.pulse,
            valid: false,
            demoOnly: true,
            algorithmValid:
              typeof result.algorithmValid === "boolean" ? result.algorithmValid : null,
            reason:
              typeof result.reason === "string"
                ? result.reason
                : "prototype_not_clinically_validated",
          });
        }
      };
    });
  }
}

// By default the BP bridge shares the sensor bridge's Pi host, on port 8082.
// NETWORK CHANGE: Pi browser + loopback sensor URL needs no IP edit.
// For a laptop browser set VITE_SENSOR_WS_URL to the Pi IP; BP follows it.
// Set VITE_BP_WS_URL only if BP uses a different host. Restart Vite after edits.
const configuredUrl = (import.meta as any).env?.VITE_BP_WS_URL?.trim();
const pageHost = typeof window === "undefined" ? "" : window.location.hostname;
const url = resolveBpUrl(configuredUrl, (import.meta as any).env?.VITE_SENSOR_WS_URL, pageHost);
export const bpPrototypeService = url ? new BpPrototypeService(url) : null;
