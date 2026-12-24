import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { adminSupabase } from "../lib/adminAuth";
import { adminLoginEmail, hasAdminAccess } from "../lib/adminIdentity";

export default function AdminLogin() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!adminSupabase) {
      setError("Admin login is not configured. Contact the system administrator.");
      return;
    }
    setBusy(true);
    setShowPassword(false);
    try {
      const email = adminLoginEmail(username);
      const result = await adminSupabase.auth.signInWithPassword({ email, password });
      setPassword("");
      if (result.error)
        throw new Error(
          "Unable to sign in. Check your username and password or contact the system administrator.",
        );
      if (!(await hasAdminAccess(adminSupabase))) {
        await adminSupabase.auth.signOut({ scope: "local" });
        throw new Error(
          "Admin access is unavailable. Contact the system administrator to check your account and permissions.",
        );
      }
      navigate("/admin/qr", { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to sign in. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-[#0f2557] to-slate-900 p-6">
      <section className="w-full max-w-md rounded-3xl bg-white p-8 shadow-xl">
        <ShieldCheck className="mb-4 h-12 w-12 text-sky-600" aria-hidden="true" />
        <h1 className="text-3xl font-bold text-slate-900">Admin login</h1>
        <p className="mt-2 mb-6 text-slate-600">Sign in with your authorized staff account.</p>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor="admin-username" className="mb-1 block font-medium text-slate-700">
              Username
            </label>
            <input
              id="admin-username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={40}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              disabled={busy}
              className="w-full rounded-xl border border-slate-300 p-3 text-slate-900 focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <div>
            <label htmlFor="admin-password" className="mb-1 block font-medium text-slate-700">
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                className="w-full rounded-xl border border-slate-300 p-3 pr-14 text-slate-900 focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                disabled={busy}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-controls="admin-password"
                className="absolute inset-y-0 right-1 flex w-11 items-center justify-center rounded-lg text-slate-500 hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-sky-500 disabled:opacity-50"
              >
                {showPassword ? (
                  <EyeOff size={20} aria-hidden="true" />
                ) : (
                  <Eye size={20} aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {error}
            </p>
          )}
          <button
            disabled={busy}
            className="w-full rounded-xl bg-sky-600 p-3 font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="mt-5 text-sm text-slate-500">
          Accounts are provided by the system administrator.
        </p>
        <Link to="/" className="mt-4 inline-block font-medium text-sky-700">
          ← Back to home
        </Link>
      </section>
    </main>
  );
}
