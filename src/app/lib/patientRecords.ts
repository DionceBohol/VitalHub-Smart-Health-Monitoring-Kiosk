import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoredPatient } from "./patientQr";

/** Load the shared registry, including rows beyond Supabase's response limit. */
export async function loadSharedPatients(
  client: SupabaseClient,
  signal: AbortSignal,
): Promise<StoredPatient[]> {
  const patients: StoredPatient[] = [];
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client
      .from("patients")
      .select(
        "patient_id, name, email, dob, qr_id, registered_at, contact, gender, department, role",
      )
      .order("registered_at", { ascending: false })
      .order("patient_id", { ascending: true })
      .range(offset, offset + pageSize - 1)
      .abortSignal(signal);
    if (error) throw error;
    if (signal.aborted) throw new DOMException("Loading cancelled", "AbortError");
    const rows = data ?? [];
    patients.push(
      ...rows.map((row) => ({
        version: 1 as const,
        type: "vitalhub.patient" as const,
        patientId: row.patient_id,
        name: row.name,
        email: row.email ?? "",
        dob: row.dob ?? "",
        qrId: row.qr_id ?? "",
        registeredAt: row.registered_at,
        contact: row.contact ?? undefined,
        gender: row.gender ?? undefined,
        department: row.department ?? undefined,
        role: row.role ?? undefined,
      })),
    );
    if (rows.length < pageSize) return patients;
  }
}
