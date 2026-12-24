import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY;
const storageKey = "vitalhub-admin-auth";
// Separate from the anonymous patient kiosk; closing the tab removes persistence.
export const adminSupabase =
  url && key
    ? createClient(url, key, {
        auth: {
          storageKey,
          storage: window.sessionStorage,
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      })
    : null;

export async function logoutAdmin() {
  try {
    await adminSupabase?.auth.signOut({ scope: "local" });
  } finally {
    sessionStorage.removeItem(storageKey);
    window.location.replace("/admin/login");
  }
}
