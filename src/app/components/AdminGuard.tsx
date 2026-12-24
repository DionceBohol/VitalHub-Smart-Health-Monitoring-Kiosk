import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { adminSupabase, logoutAdmin } from "../lib/adminAuth";
import { hasAdminAccess } from "../lib/adminIdentity";

export default function AdminGuard() {
  const location = useLocation();
  const [access, setAccess] = useState<"checking" | "allowed" | "denied">("checking");
  useEffect(() => {
    let active = true;
    let generation = 0;
    const check = async () => {
      const request = ++generation;
      const allowed = await hasAdminAccess(adminSupabase);
      if (active && request === generation) setAccess(allowed ? "allowed" : "denied");
    };
    setAccess("checking");
    void check();
    const subscription = adminSupabase?.auth.onAuthStateChange((event) => {
      // Do not await Supabase calls within the Auth callback.
      if (event === "SIGNED_OUT") {
        generation++;
        setAccess("denied");
      }
    });
    const timer = window.setInterval(check, 60_000);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
      subscription?.data.subscription.unsubscribe();
    };
  }, [location.pathname]);
  if (access === "checking")
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-slate-900 text-white"
        role="status"
      >
        Checking admin access…
      </div>
    );
  if (access === "denied") return <Navigate to="/admin/login" replace />;
  // Registration already provides Logout in its sidebar.
  const showSignOut = location.pathname.replace(/\/+$/, "") === "/admin/records";
  return (
    <>
      <Outlet />
      {showSignOut && (
        <button
          onClick={() => void logoutAdmin()}
          className="fixed bottom-2 right-4 z-50 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-lg"
        >
          Sign out
        </button>
      )}
    </>
  );
}
