import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoredBloodPressure } from "./storedBloodPressure";

export type PatientMeasurement = {
  id: string;
  created_at: string;
  completed_at: string | null;
  temperature: number | null;
  systolic: number | null;
  diastolic: number | null;
  heart_rate: number | null;
  spo2: number | null;
  height: number | null;
  weight: number | null;
  bp_prototype?: StoredBloodPressure | null;
};
const PAGE_SIZE = 20;

export async function loadPatientMeasurementPage(
  client: SupabaseClient,
  patientId: string,
  page: number,
  signal: AbortSignal,
) {
  const { data, error } = await client
    .from("health_measurements")
    .select("*")
    .eq("patient_id", patientId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    // Supabase's end is inclusive: fetch one extra row to detect another page.
    .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    .abortSignal(signal);
  if (error) throw error;
  const rows = (data || []) as PatientMeasurement[];
  return { records: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
}
