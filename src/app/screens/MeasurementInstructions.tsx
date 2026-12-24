import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Activity, ArrowRight, History, LogOut } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import type { StoredPatient } from "../lib/patientQr";

export default function MeasurementInstructions() {
  const navigate = useNavigate();
  const [patient, setPatient] = useState<StoredPatient | null>(null);
  useEffect(() => {
    try {
      setPatient(JSON.parse(sessionStorage.getItem("scannedPatient") || "null"));
    } catch {
      navigate("/verify", { replace: true });
    }
  }, [navigate]);
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto grid h-full max-w-6xl grid-cols-[1.2fr_0.8fr] gap-4">
        <section className="patient-welcome flex min-h-0 flex-col justify-center overflow-y-auto rounded-3xl bg-white p-8 shadow-xl xl:p-10">
          <div className="flex items-center gap-4">
            <div className="rounded-2xl bg-blue-600 p-3 text-white">
              <Activity className="h-7 w-7" />
            </div>
            <div>
              <p className="text-sm font-semibold uppercase tracking-wider text-blue-600">
                Welcome to VitalHub
              </p>
              <h1 className="text-3xl font-bold text-slate-900">{patient?.name || "Patient"}</h1>
            </div>
          </div>
          <h2 className="mt-10 text-3xl font-bold text-slate-900">Ready for your health check?</h2>
          <p className="mt-4 max-w-xl text-lg leading-relaxed text-slate-600">
            Choose the measurements you want to take. You can do them in any order and submit
            whenever you are finished.
          </p>
        </section>
        <aside className="flex flex-col rounded-3xl bg-[#0f2557] p-7 text-white shadow-xl">
          <p className="text-sm font-semibold uppercase tracking-wider text-sky-300">
            Your check-up
          </p>
          <h2 className="mt-2 text-2xl font-bold">Start when ready</h2>
          <p className="mt-5 text-sm leading-relaxed text-slate-200">
            You will choose each measurement on the next page. Skipped measurements are not required
            and will not appear in your final summary.
          </p>
          <div className="mt-auto space-y-3">
            <button
              onClick={() => navigate("/measurements")}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-500 py-3 text-lg font-bold hover:bg-sky-400"
            >
              Start measurements <ArrowRight className="h-5 w-5" />
            </button>
            <button
              onClick={() => navigate("/history")}
              className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/30 py-2.5 font-semibold text-sky-100 hover:bg-white/10"
            >
              <History className="h-5 w-5" /> View my history
            </button>
            <button
              onClick={() => {
                sessionStorage.clear();
                navigate("/kiosk", { replace: true });
              }}
              className="flex w-full items-center justify-center gap-2 rounded-2xl py-2 text-sm font-semibold text-sky-200 hover:bg-white/10"
            >
              <LogOut className="h-4 w-4" /> Cancel Check-up
            </button>
          </div>
        </aside>
      </div>
    </KioskLayout>
  );
}
