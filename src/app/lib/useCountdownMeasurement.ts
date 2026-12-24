import { useEffect, useRef, useState } from "react";
import { waitForMeasurementCountdown } from "./measurementCountdown";

export function useCountdownMeasurement() {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
    },
    [],
  );

  const run = async <T>(read: (signal: AbortSignal) => Promise<T>): Promise<T | undefined> => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError(null);
    try {
      await waitForMeasurementCountdown(controller.signal, setSeconds);
      if (controller.signal.aborted) return;
      setSeconds(null);
      const result = await read(controller.signal);
      if (!controller.signal.aborted) return result;
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e instanceof Error ? e.message : "Unable to read sensor.");
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        setSeconds(null);
      }
      active.current = null;
    }
  };
  return { busy, seconds, error, setError, run };
}
