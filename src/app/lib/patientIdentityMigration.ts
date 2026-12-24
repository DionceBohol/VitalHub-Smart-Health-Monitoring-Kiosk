/** Read old QR/browser records without invalidating already-issued patient IDs. */
export function normalizePatientIdentityFields(value: unknown): any {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const { studentId, ...patient } = value as Record<string, unknown>;
  if (patient.patientId === undefined && typeof studentId === "string") {
    patient.patientId = studentId;
  }
  return patient;
}

export function migratePatientIdentityStorage(
  storage: Pick<Storage, "length" | "key" | "getItem" | "setItem">,
) {
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== "scannedPatient" && !key?.startsWith("vitalhub.patient.")) continue;
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const value = JSON.parse(raw);
      if (!value || typeof value !== "object" || !("studentId" in value)) continue;
      storage.setItem(key, JSON.stringify(normalizePatientIdentityFields(value)));
    } catch {
      /* Leave malformed or read-only entries untouched. */
    }
  }
}
