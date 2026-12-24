const adminUsername = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const adminDomain = "@admin.vitalhub.invalid";

// Supabase Auth uses an email alias for each staff username.
// Reserved .invalid domain: these are login aliases, not email inboxes.
export function adminLoginEmail(username: string) {
  const normalized = username.trim().toLowerCase();
  if (!adminUsername.test(normalized)) {
    throw new Error(
      "Enter a valid username (3–40 letters, numbers, dots, underscores or hyphens).",
    );
  }
  return normalized + adminDomain;
}

export function adminDisplayName(email?: string | null) {
  if (!email?.toLowerCase().endsWith(adminDomain)) return "Staff";
  const username = email.slice(0, -adminDomain.length);
  if (!adminUsername.test(username.toLowerCase())) return "Staff";
  return username.charAt(0).toUpperCase() + username.slice(1);
}

// A valid sign-in alone is insufficient. Check the staff allowlist on the server.
export async function hasAdminAccess(client: any): Promise<boolean> {
  if (!client) return false;
  try {
    const { data, error } = await client.auth.getUser();
    if (error || !data?.user) return false;
    const result = await client.rpc("is_portal_admin");
    return !result.error && result.data === true;
  } catch {
    return false;
  }
}
