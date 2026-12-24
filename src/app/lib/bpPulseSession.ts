// Current prototype preview. Submission stores SYS/DIA with explicit prototype
// metadata; never substitute its pulse estimate for the optical heart rate.
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const BP_PULSE_KEYS = ["bpPulseAttempt", "bpPulsePreview"] as const;
const owner = (store: Store) => {
  try {
    return JSON.parse(store.getItem("scannedPatient") || "null")?.patientId || null;
  } catch {
    return null;
  }
};
export function clearBpPulse(store: Store) {
  for (const key of BP_PULSE_KEYS) store.removeItem(key);
}
export function beginBpPulse(store: Store): string {
  clearBpPulse(store);
  const token = `${Date.now()}-${Math.random()}`;
  store.setItem("bpPulseAttempt", JSON.stringify({ token, patientId: owner(store) }));
  return token;
}
export function saveBpPulse(
  store: Store,
  token: string,
  result: {
    pulse: number | null;
    systolic?: number | null;
    diastolic?: number | null;
    map?: number | null;
    valid: false;
    demoOnly: true;
    algorithmValid?: boolean | null;
  },
  now = Date.now(),
) {
  const attempt = JSON.parse(store.getItem("bpPulseAttempt") || "null");
  if (
    !attempt ||
    attempt.token !== token ||
    !attempt.patientId ||
    attempt.patientId !== owner(store)
  )
    return;
  if (
    result.valid !== false ||
    result.demoOnly !== true ||
    (result.pulse !== null && (!Number.isFinite(result.pulse) || result.pulse <= 0))
  )
    return;
  const optionalReading = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  store.setItem(
    "bpPulsePreview",
    JSON.stringify({
      ...attempt,
      pulse: result.pulse,
      systolic: optionalReading(result.systolic),
      diastolic: optionalReading(result.diastolic),
      map: optionalReading(result.map),
      algorithmValid: result.algorithmValid ?? null,
      capturedAt: now,
    }),
  );
}
export type BpPrototypePreview = {
  pulse: number | null;
  systolic: number | null;
  diastolic: number | null;
  map: number | null;
  algorithmValid: boolean | null;
};
export function readBpPreview(store: Store, now = Date.now()): BpPrototypePreview | null {
  try {
    const preview = JSON.parse(store.getItem("bpPulsePreview") || "null");
    const attempt = JSON.parse(store.getItem("bpPulseAttempt") || "null");
    if (
      !preview ||
      !attempt ||
      !owner(store) ||
      preview.patientId !== owner(store) ||
      preview.token !== attempt.token ||
      preview.patientId !== attempt.patientId ||
      !Number.isFinite(preview.capturedAt) ||
      now < preview.capturedAt ||
      now - preview.capturedAt > 2 * 60 * 60 * 1000 ||
      (preview.pulse !== null &&
        (typeof preview.pulse !== "number" ||
          !Number.isFinite(preview.pulse) ||
          preview.pulse <= 0))
    )
      return null;
    const reading = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
    return {
      pulse: preview.pulse,
      systolic: reading(preview.systolic),
      diastolic: reading(preview.diastolic),
      map: reading(preview.map),
      algorithmValid: typeof preview.algorithmValid === "boolean" ? preview.algorithmValid : null,
    };
  } catch {
    return null;
  }
}
export function readBpPulse(
  store: Store,
  now = Date.now(),
): { pulse: number | null; algorithmValid: boolean | null } | null {
  const preview = readBpPreview(store, now);
  return preview ? { pulse: preview.pulse, algorithmValid: preview.algorithmValid } : null;
}
