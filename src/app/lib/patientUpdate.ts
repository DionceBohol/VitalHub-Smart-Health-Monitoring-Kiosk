import { isPatientRole } from "./patientRoles.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoredPatient } from "./patientQr";

export type PatientEdits = Pick<
  StoredPatient,
  "name" | "email" | "dob" | "contact" | "gender" | "department" | "role"
>;

/** Update only profile fields; preserve the identifier linking QR codes and history. */
export async function updatePatient(
  client: SupabaseClient | null,
  storage: Pick<Storage, "setItem">,
  original: StoredPatient,
  edits: PatientEdits,
) {
  const fields = {
    name: edits.name.trim(),
    email: edits.email.trim(),
    dob: edits.dob.trim(),
    contact: edits.contact?.trim() || "",
    gender: edits.gender?.trim() || "",
    department: edits.department?.trim() || "",
    role: edits.role?.trim() || undefined,
  };
  if (fields.role && !isPatientRole(fields.role)) {
    throw new Error("Select a role: Student, Faculty, or Staff.");
  }
  if (
    !fields.name ||
    !fields.dob ||
    !fields.department ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)
  ) {
    throw new Error("Name, a valid email, date of birth, and Department / Course are required.");
  }
  let patient: StoredPatient = { ...original, ...fields };
  if (client) {
    const { data, error } = await client
      .from("patients")
      .update({ ...fields, role: fields.role ?? null })
      .eq("patient_id", original.patientId)
      .select(
        "patient_id, name, email, dob, contact, gender, department, role, qr_id, registered_at",
      )
      .single();
    if (error?.code === "23505")
      throw new Error(
        "Another patient already has this name or email address. Use different details or review the existing record.",
      );
    if (error || !data || data.patient_id !== original.patientId) {
      throw new Error(
        "Unable to save changes. Check your connection and update permissions, then retry.",
      );
    }
    patient = {
      ...original,
      name: data.name,
      email: data.email,
      dob: data.dob,
      contact: data.contact ?? "",
      gender: data.gender ?? "",
      department: data.department ?? "",
      role: data.role ?? undefined,
      qrId: data.qr_id,
      registeredAt: data.registered_at,
    };
  }
  let cacheWarning = false;
  try {
    storage.setItem(`vitalhub.patient.${patient.patientId}`, JSON.stringify(patient));
  } catch {
    if (!client)
      throw new Error("Unable to save changes in this browser. Check browser storage and retry.");
    cacheWarning = true;
  }
  return { patient, cacheWarning };
}
