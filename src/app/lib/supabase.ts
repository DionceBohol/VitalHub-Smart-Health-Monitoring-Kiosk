import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY;

// Do not put a Supabase service-role key in a Vite environment file: Vite
// exposes VITE_* values to every browser that opens the kiosk.
export const supabase = url && key ? createClient(url, key) : null;

export const isSupabaseConfigured = Boolean(supabase);
