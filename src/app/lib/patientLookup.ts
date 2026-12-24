import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoredPatient } from "./patientQr";

/** QR codes identify a record, not authenticate a user. Always use saved profile data,
 * not the old name/email/DOB embedded in a printed QR, after an admin edits it. */
export async function lookupPatient(
  client: SupabaseClient | null,
  storage: Pick<Storage, "getItem" | "setItem">,
  patientId: string,
): Promise<StoredPatient | null> {
  if (!patientId.trim()) return null;
  patientId = patientId.trim();
  if (client) {
    const request = async () => {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      try {
        return await Promise.race([
          client
            .from("patients")
            .select(
              "patient_id, name, email, dob, qr_id, registered_at, contact, gender, department, role",
            )
            .eq("patient_id", patientId)
            .abortSignal(controller.signal)
            .maybeSingle(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error("Patient lookup timed out"));
            }, 12000);
          }),
        ]);
      } finally {
        clearTimeout(timer!);
      }
    };
    // Retry transient failures once, never authorize using a stale local cache.
    let response;
    let timedOut = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        response = await request();
        if (!response.error || (response.status >= 400 && response.status < 500)) break;
      } catch (issue) {
        timedOut = issue instanceof Error && issue.message === "Patient lookup timed out";
        response = null;
      }
    }
    if (!response || response.error) {
      const status = response?.status;
      const code = response?.error?.code;
      let reason =
        "Cannot reach Supabase from this device. Check this device's internet connection and try again.";
      if (timedOut || response?.error?.message?.includes("AbortError")) {
        reason =
          "Supabase took too long to respond. Check this device's internet connection and scan again.";
      } else if (status === 401 || status === 403 || code === "42501") {
        reason =
          "Supabase denied access. Ask the administrator to check the API configuration and patient-table permissions.";
      } else if (
        code === "42703" ||
        code === "42P01" ||
        code === "PGRST204" ||
        code === "PGRST205"
      ) {
        reason =
          "The patient database structure does not match the app. Ask the administrator to check the patients table.";
      } else if (status && status >= 500) {
        reason = "Supabase is temporarily unavailable. Please try again shortly.";
      } else if (status && status >= 400) {
        reason = `The patient lookup was rejected by Supabase (HTTP ${status}). Ask the administrator to check the database configuration.`;
      }
      throw new Error(`Unable to verify the patient. ${reason}`);
    }
    const { data } = response;
    // Do not revive deleted records or use stale profile data from another browser's cache.
    if (!data || data.patient_id !== patientId) return null;
    const patient: StoredPatient = {
      version: 1,
      type: "vitalhub.patient",
      patientId: data.patient_id,
      name: data.name,
      email: data.email,
      dob: data.dob,
      qrId: data.qr_id,
      registeredAt: data.registered_at,
      contact: data.contact ?? undefined,
      gender: data.gender ?? undefined,
      department: data.department ?? undefined,
      role: data.role ?? undefined,
    };
    try {
      storage.setItem(`vitalhub.patient.${patientId}`, JSON.stringify(patient));
    } catch {
      /* Shared record remains authoritative. */
    }
    return patient;
  }
  try {
    const patient = JSON.parse(storage.getItem(`vitalhub.patient.${patientId}`) || "null");
    if (
      !patient ||
      patient.patientId !== patientId ||
      patient.version !== 1 ||
      patient.type !== "vitalhub.patient"
    )
      return null;
    return ["name", "email", "dob", "qrId", "registeredAt"].every(
      (field) => typeof patient[field] === "string",
    )
      ? patient
      : null;
  } catch {
    return null;
  }
}
