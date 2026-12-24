import { isPatientRole } from "./patientRoles.ts";
import { supabase } from "./supabase";
import { isStoredBloodPressure, type StoredBloodPressure } from "./storedBloodPressure";

export type CheckupMeasurements = {
  temperature?: number | null;
  systolic?: number | null;
  diastolic?: number | null;
  heartRate?: number | null;
  spo2?: number | null;
  height?: number | null;
  weight?: number | null;
  bpPrototype?: StoredBloodPressure | null;
};

export function readMeasurementProgress(
  store: Pick<Storage, "getItem"> = sessionStorage,
): CheckupMeasurements {
  try {
    return JSON.parse(store.getItem("measurements") || "{}") as CheckupMeasurements;
  } catch {
    return {};
  }
}

export function hasRecordedMeasurements(measurements: CheckupMeasurements): boolean {
  return (
    isStoredBloodPressure(measurements.bpPrototype) ||
    Object.values(measurements).some((value) => typeof value === "number" && Number.isFinite(value))
  );
}

// Valid RFC4122 v4 UUID generator for non-HTTPS / plain HTTP environments
const generateUUID = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

function activeCheckupId(): string {
  let id = sessionStorage.getItem("activeCheckupId");
  // Regenerate if missing or if an old non-UUID formatted string was saved
  if (!id || !id.includes("-") || id.startsWith("id-")) {
    id = generateUUID();
    sessionStorage.setItem("activeCheckupId", id);
  }
  return id;
}

/** Persists an accepted reading locally and to Supabase when it is configured. */
export async function saveMeasurementProgress(
  update: CheckupMeasurements,
  complete = false,
): Promise<CheckupMeasurements> {
  const measurements = { ...readMeasurementProgress(), ...update };
  if (measurements.bpPrototype && !isStoredBloodPressure(measurements.bpPrototype))
    throw new Error("Incomplete or invalid BP reading. Please take the measurement again.");
  if (!supabase) {
    if (measurements.heartRate != null || measurements.spo2 != null)
      throw new Error(
        "Heart rate and SpO₂ could not be saved: the database connection is not configured.",
      );
    if (measurements.bpPrototype)
      throw new Error("BP could not be saved: the database connection is not configured.");
    sessionStorage.setItem("measurements", JSON.stringify(measurements));
    return measurements;
  }

  let patient: { patientId?: string; role?: string } | null = null;
  try {
    patient = JSON.parse(sessionStorage.getItem("scannedPatient") || "null");
  } catch {
    // Session parsing fallback
  }
  if (!patient?.patientId)
    throw new Error("Patient session is missing. Scan the patient QR code again.");

  const checkupId = activeCheckupId();
  const systolic = measurements.bpPrototype?.systolic ?? measurements.systolic ?? null;
  const diastolic = measurements.bpPrototype?.diastolic ?? measurements.diastolic ?? null;
  const { error } = await supabase.from("health_measurements").upsert(
    {
      id: checkupId,
      patient_id: patient.patientId,
      // Snapshot the patient's role for this check-up; unknown legacy roles stay null.
      role: isPatientRole(patient.role) ? patient.role : null,
      temperature: measurements.temperature ?? null,
      systolic,
      diastolic,
      heart_rate: measurements.heartRate ?? null,
      spo2: measurements.spo2 ?? null,
      height: measurements.height ?? null,
      weight: measurements.weight ?? null,
      // SYS/DIA use the existing columns; retain provenance so downstream views
      // can distinguish prototype readings from clinically validated readings.
      ...(Object.hasOwn(measurements, "bpPrototype")
        ? { bp_prototype: measurements.bpPrototype }
        : {}),
      completed_at: complete ? new Date().toISOString() : null,
    },
    { onConflict: "id" },
  );

  if (error) {
    if (measurements.bpPrototype && error.code === "22P02" && /integer/i.test(error.message || ""))
      throw new Error(
        "BP decimal values need a database update: run supabase/use_existing_bp_columns.sql in Supabase SQL Editor, then submit again.",
      );
    if (["PGRST204", "42703"].includes(error.code) && /\bspo2\b/i.test(error.message || ""))
      throw new Error(
        "SpO₂ saving needs the database update: run supabase/add_spo2.sql in Supabase SQL Editor, then tap Continue again.",
      );
    if (error.message?.includes("bp_prototype"))
      throw new Error(
        "BP saving needs the database update: run supabase/add_bp_prototype.sql in Supabase SQL Editor, then submit again.",
      );
    throw new Error(`Measurement could not be saved to Supabase: ${error.message}`);
  }
  // Verify optical readings and mirrored BP on the exact row, including later
  // sensor saves and final submission. Detect missing or rounded values.
  if (measurements.spo2 != null || measurements.bpPrototype) {
    const { data: saved, error: verificationError } = await supabase
      .from("health_measurements")
      .select("id, heart_rate, spo2, systolic, diastolic")
      .eq("id", checkupId)
      .single();
    if (verificationError)
      throw new Error(
        `Unable to confirm saved measurements. Please retry. ${verificationError.message}`,
      );
    if (!saved || saved.id !== checkupId)
      throw new Error("The saved check-up could not be confirmed. Please retry.");
    if (
      measurements.spo2 != null &&
      (saved.spo2 !== measurements.spo2 || saved.heart_rate !== (measurements.heartRate ?? null))
    )
      throw new Error(
        "The database did not retain the heart rate and SpO₂ shown on this screen. Please retry; if this repeats, ask the administrator to check database triggers and the app version.",
      );
    if (measurements.bpPrototype && (saved.systolic !== systolic || saved.diastolic !== diastolic))
      throw new Error(
        "The database did not retain the exact BP readings. Run supabase/use_existing_bp_columns.sql, then submit again.",
      );
  }
  sessionStorage.setItem("measurements", JSON.stringify(measurements));
  return measurements;
}
