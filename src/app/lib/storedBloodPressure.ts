export type StoredBloodPressure = {
  systolic: number;
  diastolic: number;
  source: "bp_esp32_prototype";
  clinicalValidated: false;
  algorithmValid: boolean | null;
};

const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

export function isStoredBloodPressure(value: unknown): value is StoredBloodPressure {
  if (!value || typeof value !== "object") return false;
  const bp = value as StoredBloodPressure;
  return (
    bp.source === "bp_esp32_prototype" &&
    bp.clinicalValidated === false &&
    positive(bp.systolic) &&
    positive(bp.diastolic) &&
    (bp.algorithmValid === true || bp.algorithmValid === null)
  );
}

export function storedBloodPressure(
  preview: {
    systolic: number | null;
    diastolic: number | null;
    algorithmValid: boolean | null;
  } | null,
): StoredBloodPressure {
  if (
    !preview ||
    !positive(preview.systolic) ||
    !positive(preview.diastolic) ||
    preview.algorithmValid === false
  )
    throw new Error(
      "No complete BP reading is available. Take the measurement again before submitting.",
    );
  return {
    systolic: preview.systolic,
    diastolic: preview.diastolic,
    source: "bp_esp32_prototype",
    clinicalValidated: false,
    algorithmValid: preview.algorithmValid,
  };
}

export function historyBloodPressure(record: {
  systolic: number | null;
  diastolic: number | null;
  bp_prototype?: unknown;
}): string {
  if (isStoredBloodPressure(record.bp_prototype))
    return `${record.bp_prototype.systolic}/${record.bp_prototype.diastolic} mmHg · Prototype`;
  return `${record.systolic ?? "—"}/${record.diastolic ?? "—"} mmHg`;
}
