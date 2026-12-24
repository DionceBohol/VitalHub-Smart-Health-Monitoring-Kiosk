/**
 * Tracks only the choices completed in the current kiosk check-up.  This is
 * separate from the clinical measurement record so an unavailable prototype
 * sensor cannot create a fake clinical result.
 */
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type MeasurementChoice = "bloodPressure" | "temperature" | "heartRate" | "weight" | "height";
const FLOW_KEY = "completedMeasurementChoices";

function patientId(store: Store): string | null {
  try {
    const value = JSON.parse(store.getItem("scannedPatient") || "null") as {
      patientId?: unknown;
    } | null;
    return typeof value?.patientId === "string" && value.patientId ? value.patientId : null;
  } catch {
    return null;
  }
}

function readFlow(store: Store): MeasurementChoice[] {
  const owner = patientId(store);
  if (!owner) return [];
  try {
    const saved = JSON.parse(store.getItem(FLOW_KEY) || "null") as {
      patientId?: unknown;
      completed?: unknown;
    } | null;
    if (saved?.patientId !== owner || !Array.isArray(saved.completed)) return [];
    return saved.completed.filter(
      (choice): choice is MeasurementChoice =>
        choice === "bloodPressure" ||
        choice === "temperature" ||
        choice === "heartRate" ||
        choice === "weight" ||
        choice === "height",
    );
  } catch {
    return [];
  }
}

export function completedMeasurements(store: Store): MeasurementChoice[] {
  return [...new Set(readFlow(store))];
}

export function markMeasurementComplete(store: Store, choice: MeasurementChoice) {
  const owner = patientId(store);
  if (!owner) return;
  const completed = new Set(readFlow(store));
  completed.add(choice);
  store.setItem(FLOW_KEY, JSON.stringify({ patientId: owner, completed: [...completed] }));
}

export function unmarkMeasurementComplete(store: Store, choice: MeasurementChoice) {
  const owner = patientId(store);
  if (!owner) return;
  store.setItem(
    FLOW_KEY,
    JSON.stringify({
      patientId: owner,
      completed: readFlow(store).filter((item) => item !== choice),
    }),
  );
}

export function clearCheckupFlow(store: Store) {
  store.removeItem(FLOW_KEY);
}
