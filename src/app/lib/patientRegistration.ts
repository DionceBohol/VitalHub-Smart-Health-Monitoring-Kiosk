import { isPatientRole } from "./patientRoles.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoredPatient } from "./patientQr";

type Identity = Pick<StoredPatient, "patientId" | "name" | "email">;
type PatientStorage = Pick<Storage, "length" | "key" | "getItem" | "setItem">;

export function normalizePatientIdentity(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function duplicatePatientFields(candidate: Identity, existing: Identity): string[] {
  return (
    [
      ["patientId", "Patient ID"],
      ["name", "full name"],
      ["email", "email address"],
    ] as const
  )
    .filter(
      ([field]) =>
        normalizePatientIdentity(candidate[field]) === normalizePatientIdentity(existing[field]),
    )
    .map(([, label]) => label);
}

function rejectDuplicate(candidate: Identity, existing: Identity) {
  const matches = duplicatePatientFields(candidate, existing);
  if (matches.length)
    throw new Error(
      `A patient with this ${matches.join(" / ")} already exists. Open Patient Records to view or edit the existing patient.`,
    );
}

/** Registration must never overwrite an existing patient. The unique indexes in
 * supabase/prevent_duplicate_patients.sql additionally protect concurrent clients. */
export async function registerPatient(
  client: SupabaseClient | null,
  storage: PatientStorage,
  patient: StoredPatient,
) {
  if (!isPatientRole(patient.role)) {
    throw new Error("Select a role: Student, Faculty, or Staff.");
  }
  if (
    !patient.patientId.trim() ||
    !patient.name.trim() ||
    !patient.email.trim() ||
    !patient.department?.trim()
  ) {
    throw new Error("Patient ID, full name, email, and Department / Course are required.");
  }
  if (client) {
    // Check all pages, including older registrations beyond the API response limit.
    // Compare literal values locally: '%' and '_' in an email/name are not wildcards.
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await client
        .from("patients")
        .select("patient_id, name, email")
        .order("patient_id", { ascending: true })
        .range(offset, offset + pageSize - 1);
      if (error || !data)
        throw new Error(
          "Unable to check existing patients. Check your connection and try again. No patient was registered.",
        );
      for (const row of data)
        rejectDuplicate(patient, { patientId: row.patient_id, name: row.name, email: row.email });
      if (data.length < pageSize) break;
    }
    const { error } = await client.from("patients").insert({
      patient_id: patient.patientId,
      name: patient.name,
      email: patient.email,
      dob: patient.dob,
      qr_id: patient.qrId,
      registered_at: patient.registeredAt,
      contact: patient.contact ?? null,
      gender: patient.gender ?? null,
      department: patient.department,
      role: patient.role,
    });
    if (error?.code === "23505")
      throw new Error(
        "This patient already exists (matching Patient ID, name, email, or QR ID). Open Patient Records instead of registering again.",
      );
    if (error)
      throw new Error(
        "Unable to register the patient. Check your connection and database access, then retry.",
      );
    // A failed cache write must not disguise a successful shared registration.
    try {
      storage.setItem(`vitalhub.patient.${patient.patientId}`, JSON.stringify(patient));
    } catch {
      return { cacheWarning: true };
    }
  } else {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith("vitalhub.patient.")) continue;
      let existing;
      try {
        existing = JSON.parse(storage.getItem(key) || "null");
      } catch {
        continue;
      }
      if (
        existing &&
        ["patientId", "name", "email"].every((field) => typeof existing[field] === "string")
      )
        rejectDuplicate(patient, existing);
    }
    // Also protect a damaged entry with the same ID from accidental replacement.
    if (storage.getItem(`vitalhub.patient.${patient.patientId}`) !== null) {
      throw new Error(
        "An entry with this Patient ID already exists in this browser. Review Patient Records first.",
      );
    }
    storage.setItem(`vitalhub.patient.${patient.patientId}`, JSON.stringify(patient));
  }
  return { cacheWarning: false };
}
