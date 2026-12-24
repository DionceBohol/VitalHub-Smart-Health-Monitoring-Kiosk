import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowLeft, History } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import { supabase } from "../lib/supabase";
import { isStoredBloodPressure } from "../lib/storedBloodPressure";
import { bloodPressureRange } from "../lib/readingRange";
import type { PatientMeasurement } from "../lib/patientMeasurementHistory";
import { CLINIC_TIME_ZONE } from "../lib/medicalCertificateData";

type Record = PatientMeasurement;

function BloodPressureReading({ record }: { record: Record }) {
  const bp = isStoredBloodPressure(record.bp_prototype) ? record.bp_prototype : record;
  return (
    <>
      {(["systolic", "diastolic"] as const).map((kind, index) => {
        const value = bp[kind];
        const range = bloodPressureRange(kind, value);
        return (
          <span key={kind}>
            {index > 0 && <span className="text-slate-500">/</span>}
            <span
              className={range.className}
              title={`${kind}: ${range.label}`}
              aria-label={`${kind}: ${value ?? "No reading"}, ${range.label}`}
            >
              {typeof value === "number" && Number.isFinite(value) && value > 0 ? value : "—"}
            </span>
          </span>
        );
      })}{" "}
      <span className="text-slate-600">mmHg</span>
    </>
  );
}
export default function PatientHistory() {
  const navigate = useNavigate();
  const [records, setRecords] = useState<Record[]>([]);
  const [message, setMessage] = useState("Loading your measurement history…");
  useEffect(() => {
    const run = async () => {
      try {
        const patient = JSON.parse(sessionStorage.getItem("scannedPatient") || "null");
        if (!patient?.patientId || !supabase) {
          setMessage("No saved measurement history is available.");
          return;
        }
        const { data, error } = await supabase
          .from("health_measurements")
          .select("*")
          .eq("patient_id", patient.patientId)
          .order("created_at", { ascending: false })
          .limit(6);
        if (error) throw error;
        setRecords(data || []);
        setMessage(data?.length ? "" : "No completed measurements yet.");
      } catch {
        setMessage("Unable to load measurement history.");
      }
    };
    run();
  }, []);
  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto flex h-full max-w-6xl flex-col rounded-3xl bg-white p-7 shadow-xl">
        <div className="flex shrink-0 items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <History className="h-7 w-7 text-blue-600" />
            <div>
              <h1 className="text-2xl font-bold text-slate-900">My Measurement History</h1>
              <p className="text-sm text-slate-500">Recent completed health checks</p>
            </div>
          </div>
          <button
            onClick={() => navigate("/instructions")}
            className="flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2 font-semibold text-slate-700"
          >
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-auto p-1 pb-4">
          {message ? (
            <p className="py-20 text-center text-slate-500">{message}</p>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {records.map((record, index) => (
                <article
                  key={record.created_at}
                  className="rounded-2xl border border-slate-200 border-t-4 border-t-blue-500 bg-gradient-to-br from-white to-blue-50/70 p-4 shadow-[0_6px_16px_-5px_rgba(15,23,42,0.25)]"
                >
                  <header className="mb-3 border-b border-blue-100 pb-3">
                    <h2 className="text-base font-bold text-slate-800">
                      Check-up {records.length - index}
                    </h2>
                    <p className="mt-1 text-sm text-slate-500">
                      <time dateTime={record.completed_at ?? record.created_at}>
                        {new Date(record.completed_at ?? record.created_at).toLocaleString(
                          "en-PH",
                          {
                            timeZone: CLINIC_TIME_ZONE,
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                            hour12: true,
                          },
                        )}
                      </time>{" "}
                      <span className="text-xs">(PHT)</span>
                    </p>
                  </header>
                  <dl className="divide-y divide-slate-200/70">
                    {[
                      ["Temperature", `${record.temperature ?? "—"} °C`],
                      ["Blood pressure", ""],
                      ["Pulse", `${record.heart_rate ?? "—"} BPM`],
                      ["SpO₂", `${record.spo2 ?? "—"} %`],
                      ["Height", `${record.height ?? "—"} cm`],
                      ["Weight", `${record.weight ?? "—"} kg`],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2.5 text-sm"
                      >
                        <dt className="text-slate-600">{label}</dt>
                        <dd className="ml-auto text-right font-bold tabular-nums text-slate-900">
                          {label === "Blood pressure" ? (
                            <BloodPressureReading record={record} />
                          ) : (
                            value
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
          )}
        </div>
        <p className="mt-2 shrink-0 text-xs text-slate-600">
          BP colors compare numbers with adult reference ranges: green within range, red outside
          range. They do not confirm device accuracy or diagnose a condition.
        </p>
      </div>
    </KioskLayout>
  );
}
