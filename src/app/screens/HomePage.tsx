import { useNavigate } from "react-router";
import { Activity, Shield, Stethoscope, QrCode, ArrowRight, Clock } from "lucide-react";
import { useState, useEffect } from "react";

function Clock_() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="tabular-nums font-mono">
      {now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
    </span>
  );
}

export default function HomePage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-[#0f2557] to-slate-900 flex flex-col items-center justify-center px-6 relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute inset-0 pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 rounded-full bg-sky-500/10 blur-3xl" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 rounded-full bg-blue-600/10 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_transparent_60%,_rgba(0,0,0,0.4)_100%)]" />
      </div>

      {/* Status bar */}
      <div className="absolute top-5 right-6 flex items-center gap-2 text-sky-300/70 text-xs font-mono">
        <Clock size={12} />
        <Clock_ />
      </div>

      <div className="relative z-10 flex flex-col items-center text-center max-w-2xl w-full">
        {/* Logo */}
        <div className="flex items-center gap-3 mb-10">
          <div className="w-14 h-14 rounded-2xl bg-sky-500 shadow-lg shadow-sky-500/30 flex items-center justify-center">
            <Activity className="w-8 h-8 text-white" strokeWidth={2.5} />
          </div>
          <div className="text-left">
            <p className="text-white text-2xl font-bold tracking-tight leading-none">VitalHub</p>
            <p className="text-sky-300 text-xs tracking-widest uppercase mt-0.5">
              Smart Health Monitoring Kiosk
            </p>
          </div>
        </div>

        {/* Heading */}
        <h1 className="text-4xl font-bold text-white leading-tight mb-3">
          Welcome to the
          <br />
          <span className="text-sky-400">Health Monitoring System</span>
        </h1>
        <p className="text-slate-400 text-base mb-14 max-w-md leading-relaxed">
          Select how you would like to proceed. Patients may start a health check-up, while
          administrators can access the management portal.
        </p>

        {/* Option cards */}
        <div className="grid grid-cols-2 gap-5 w-full max-w-xl">
          {/* Check-up */}
          <button
            onClick={() => navigate("/kiosk")}
            className="group relative bg-white/5 hover:bg-white/10 border border-white/10 hover:border-sky-400/50 rounded-2xl p-7 text-left transition-all duration-200 hover:shadow-xl hover:shadow-sky-500/10 hover:-translate-y-0.5 active:translate-y-0"
          >
            <div className="w-12 h-12 rounded-xl bg-sky-500/20 group-hover:bg-sky-500/30 flex items-center justify-center mb-5 transition-colors">
              <Stethoscope size={24} className="text-sky-400" />
            </div>
            <p className="text-white font-semibold text-lg mb-1">Health Check-up</p>
            <p className="text-slate-400 text-sm leading-snug mb-5">
              Scan your QR code and begin measuring your vitals at the kiosk.
            </p>
            <span className="inline-flex items-center gap-1.5 text-sky-400 text-xs font-semibold group-hover:gap-2.5 transition-all">
              Start Check-up <ArrowRight size={13} />
            </span>
            <div className="absolute top-5 right-5 opacity-0 group-hover:opacity-100 transition-opacity">
              <div className="w-2 h-2 rounded-full bg-sky-400 animate-pulse" />
            </div>
          </button>

          {/* Admin */}
          <button
            onClick={() => navigate("/admin/login")}
            className="group relative bg-white/5 hover:bg-white/10 border border-white/10 hover:border-emerald-400/50 rounded-2xl p-7 text-left transition-all duration-200 hover:shadow-xl hover:shadow-emerald-500/10 hover:-translate-y-0.5 active:translate-y-0"
          >
            <div className="w-12 h-12 rounded-xl bg-emerald-500/20 group-hover:bg-emerald-500/30 flex items-center justify-center mb-5 transition-colors">
              <QrCode size={24} className="text-emerald-400" />
            </div>
            <p className="text-white font-semibold text-lg mb-1">Admin Portal</p>
            <p className="text-slate-400 text-sm leading-snug mb-5">
              Register patients, generate QR codes, and manage records.
            </p>
            <span className="inline-flex items-center gap-1.5 text-emerald-400 text-xs font-semibold group-hover:gap-2.5 transition-all">
              Open Portal <ArrowRight size={13} />
            </span>
            <div className="absolute top-5 right-5 opacity-0 group-hover:opacity-100 transition-opacity">
              <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            </div>
          </button>
        </div>

        {/* Footer */}
        <div className="mt-12 flex items-center gap-2 text-slate-500 text-xs">
          <Shield size={12} />
          <span>VitalHub · School Clinic Health Monitoring System · v2.0</span>
        </div>
      </div>
    </div>
  );
}
