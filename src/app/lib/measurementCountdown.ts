/** Preparation timer only; a real sensor request must still supply the result. */
export function waitForMeasurementCountdown(
  signal: AbortSignal,
  onTick: (seconds: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>;
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(new DOMException("Measurement cancelled", "AbortError"));
    };
    if (signal.aborted) {
      cancel();
      return;
    }
    signal.addEventListener("abort", cancel, { once: true });
    const deadline = Date.now() + 3000;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      onTick(remaining);
      if (remaining === 0) {
        signal.removeEventListener("abort", cancel);
        resolve();
      } else {
        timer = setTimeout(tick, Math.min(1000, deadline - Date.now()));
      }
    };
    tick();
  });
}
