import { useEffect, useState } from "react";
import BloodPressureValue from "../components/BloodPressureValue";
import { shareResponse, type SharedHistory } from "../lib/historyShare";
import { readingRange } from "../lib/readingRange";
import { CLINIC_TIME_ZONE } from "../lib/medicalCertificateData";

export default function PhoneHistory() {
  const [history, setHistory] = useState<SharedHistory | null>(null);
  const [message, setMessage] = useState("Opening your history…");
  useEffect(() => {
    const controller = new AbortController();
    let expiryTimer: ReturnType<typeof setTimeout>;
    const token = location.hash.slice(1);
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setMessage("Scan the history QR code on the kiosk’s measurement overview to open this page.");
      return;
    }
    fetch("/api/history-share", {
      signal: controller.signal,
      cache: "no-store",
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(shareResponse)
      .then((data: SharedHistory) => {
        if (controller.signal.aborted) return;
        setHistory(data);
        setMessage("");
        expiryTimer = setTimeout(
          () => {
            setHistory(null);
            setMessage("This history link has expired. Scan a new QR code at the kiosk.");
          },
          Math.max(0, data.expiresAt - Date.now()),
        );
      })
      .catch((issue) => {
        if (!controller.signal.aborted)
          setMessage(
            issue instanceof TypeError
              ? "Cannot reach the kiosk. Connect to the same Wi-Fi and make sure the web server is running, then reload this page."
              : issue.message,
          );
      });
    return () => {
      controller.abort();
      clearTimeout(expiryTimer);
    };
  }, []);
  return (
    <main className="min-h-screen bg-slate-100 px-4 py-6 text-slate-900">
      <div className="mx-auto max-w-xl">
        <header className="mb-5">
          <p className="text-sm font-bold uppercase tracking-wide text-blue-600">VitalHub</p>
          <h1 className="mt-1 text-2xl font-bold">Your measurement history</h1>
          <p className="mt-2 text-sm text-slate-600">
            Read-only copy of your 20 most recent completed check-ups at the time the QR code was
            created.
          </p>
        </header>
        {message && (
          <p role="status" className="rounded-2xl bg-white p-5 shadow-sm">
            {message}
          </p>
        )}
        {history && (
          <>
            <p className="mb-4 text-xs text-slate-600">
              Access expires at{" "}
              {new Date(history.expiresAt).toLocaleTimeString("en-PH", {
                timeZone: CLINIC_TIME_ZONE,
                hour: "numeric",
                minute: "2-digit",
              })}{" "}
              PHT. Keep this link private.
            </p>
            <div className="space-y-4">
              {history.records.map((record, index) => (
                <article
                  key={`${record.completed_at}-${index}`}
                  className="rounded-2xl border-t-4 border-blue-500 bg-white p-5 shadow-sm"
                >
                  <h2 className="font-bold">
                    {index === 0 ? "Latest check-up" : "Previous check-up"}
                  </h2>
                  <time
                    dateTime={record.completed_at}
                    className="mt-1 block text-sm text-slate-500"
                  >
                    {new Date(record.completed_at).toLocaleString("en-PH", {
                      timeZone: CLINIC_TIME_ZONE,
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}{" "}
                    PHT
                  </time>
                  <dl className="mt-3 divide-y divide-slate-100">
                    <div className="flex flex-wrap justify-between gap-2 py-3">
                      <dt>Blood pressure</dt>
                      <dd className="font-bold">
                        <BloodPressureValue
                          systolic={record.systolic}
                          diastolic={record.diastolic}
                        />{" "}
                        <span className="text-sm text-slate-500">mmHg</span>
                      </dd>
                    </div>
                    {(
                      [
                        ["Temperature", record.temperature, "°C", "temperature"],
                        ["Heart rate", record.heart_rate, "BPM", "heartRate"],
                        ["Oxygen level", record.spo2, "%", "spo2"],
                        ["Height", record.height, "cm", "height"],
                        ["Weight", record.weight, "kg", "weight"],
                      ] as const
                    ).map(([label, value, unit, kind]) => (
                      <div key={kind} className="flex justify-between gap-2 py-3">
                        <dt>{label}</dt>
                        <dd
                          className={`font-bold ${kind === "height" || kind === "weight" ? "text-blue-600" : readingRange(kind, value).className}`}
                        >
                          {value ?? "—"} <span className="text-sm font-medium">{unit}</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </article>
              ))}
            </div>
            <p className="mt-5 text-xs leading-relaxed text-slate-600">
              Colors compare readings with reference ranges. They do not diagnose a condition or
              confirm device accuracy. Ask clinic staff about your results.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
