import { useEffect, useRef, useState } from "react";
import { Download, LoaderCircle } from "lucide-react";
import QRCode from "qrcode";
import PatientEditForm from "./PatientEditForm";
import { createPatientQrPayload, type StoredPatient } from "../lib/patientQr";
import { adminSupabase as supabase } from "../lib/adminAuth";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "./ui/dialog";
import {
  loadPatientMeasurementPage,
  type PatientMeasurement,
} from "../lib/patientMeasurementHistory";
import { historyBloodPressure } from "../lib/storedBloodPressure";

export default function PatientDetails({
  patient,
  onClose,
  onDelete,
  onUpdate,
}: {
  patient: StoredPatient;
  onClose: () => void;
  onDelete?: () => void;
  onUpdate: (patient: StoredPatient) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [qr, setQr] = useState("");
  const [qrError, setQrError] = useState("");
  const [records, setRecords] = useState<PatientMeasurement[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const downloadBusy = useRef(false);

  const downloadCheckup = async (record: PatientMeasurement) => {
    if (downloadBusy.current || saving) return;
    downloadBusy.current = true;
    setDownloadingId(record.id);
    setDownloadError("");
    try {
      // Load the PDF library only when requested; normal record browsing stays light.
      const { downloadMedicalCertificate } = await import("../lib/downloadMedicalCertificate");
      await downloadMedicalCertificate(patient, record);
    } catch (cause) {
      setDownloadError(
        cause instanceof Error ? cause.message : "Unable to generate the PDF. Please try again.",
      );
    } finally {
      downloadBusy.current = false;
      setDownloadingId(null);
    }
  };

  useEffect(() => {
    let active = true;
    setQr("");
    setQrError("");
    // Use exactly the same patient fields and scanner-safe encoding as registration.
    const { name, patientId, email, dob } = patient;
    QRCode.toDataURL(createPatientQrPayload({ name, patientId, email, dob }), {
      width: 320,
      margin: 4,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => {
        if (active) setQrError("Unable to display this patient's QR code.");
      });
    return () => {
      active = false;
    };
  }, [patient]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        if (!supabase) throw new Error("Supabase is not configured.");
        const result = await loadPatientMeasurementPage(
          supabase,
          patient.patientId,
          page,
          controller.signal,
        );
        if (!active) return;
        setHasMore(result.hasMore);
        setRecords((current) =>
          page === 0
            ? result.records
            : [
                ...current,
                ...result.records.filter(
                  (row) => !current.some((existing) => existing.id === row.id),
                ),
              ],
        );
      } catch {
        if (active)
          setError(
            supabase
              ? "Unable to load measurement history. Check the connection and database access, then retry."
              : "Supabase is not configured. Measurement history is unavailable.",
          );
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [patient.patientId, page, retry]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl bg-white p-0 sm:max-w-6xl">
        <div className="shrink-0 border-b border-slate-200 px-5 py-4 pr-12">
          <DialogTitle>{patient.name}</DialogTitle>
          <DialogDescription className="mt-1">
            Patient details, QR code and measurement history
          </DialogDescription>
        </div>
        <div className="min-h-0 overflow-y-auto p-5">
          {notice && (
            <p role="status" className="mb-4 rounded-lg bg-sky-50 p-3 text-sm text-sky-800">
              {notice}
            </p>
          )}
          <div className="grid gap-5 sm:grid-cols-[1fr_220px]">
            {editing ? (
              <PatientEditForm
                patient={patient}
                saving={saving}
                onBusy={setSaving}
                onCancel={() => setEditing(false)}
                onSaved={(updated, cacheWarning) => {
                  onUpdate(updated);
                  setEditing(false);
                  setNotice(
                    `Patient information updated. Their existing QR code still works.${cacheWarning ? " Saved to the shared database, but this browser's offline cache could not be updated." : ""}`,
                  );
                }}
              />
            ) : (
              <div>
                <button
                  onClick={() => {
                    setNotice("");
                    setEditing(true);
                  }}
                  className="mb-4 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  Edit patient info
                </button>
                <dl className="grid content-start grid-cols-2 gap-4 text-sm">
                  {[
                    ["Patient ID", patient.patientId],
                    [
                      "Role",
                      patient.role
                        ? patient.role.charAt(0).toUpperCase() + patient.role.slice(1)
                        : "Not specified",
                    ],
                    ["Department / Course", patient.department?.trim() || "Not specified"],
                    ["Email", patient.email],
                    ["Date of birth", patient.dob],
                    ["QR code ID", patient.qrId],
                    ["Registered", new Date(patient.registeredAt).toLocaleString()],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="mt-1 break-words font-medium text-slate-800">
                        {value || "Not provided"}
                      </dd>
                    </div>
                  ))}
                  {[
                    ["Contact number", patient.contact],
                    ["Gender", patient.gender],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-xs text-slate-500">{label}</dt>
                      <dd className="mt-1 break-words font-medium text-slate-800">
                        {value || "Not provided"}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
              <h3 className="text-sm font-semibold text-slate-800">Patient QR code</h3>
              {qr ? (
                <>
                  <img
                    src={qr}
                    alt={`Patient QR code for ${patient.name}`}
                    width={200}
                    height={200}
                    className="mx-auto mt-2 h-auto w-full max-w-[200px]"
                  />
                  <a
                    href={qr}
                    download={`VitalHub-${patient.patientId.replace(/[^a-zA-Z0-9_-]/g, "_")}.png`}
                    className="mt-2 inline-block text-sm font-semibold text-sky-700 underline"
                  >
                    Download QR
                  </a>
                </>
              ) : (
                <p role="status" className="py-8 text-sm text-slate-500">
                  {qrError || "Generating QR preview…"}
                </p>
              )}
            </div>
          </div>
          <section
            className="mt-5 border-t border-slate-200 pt-4"
            aria-labelledby="measurement-history-title"
          >
            <h3 id="measurement-history-title" className="text-lg font-bold text-slate-800">
              Measurement history
            </h3>
            <p className="mb-3 text-xs text-slate-500">
              Newest first · Includes completed and in-progress saved check-ups
            </p>
            <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Download a prefilled certificate draft for each check-up. Readings are unverified;
              assessment and signature must be completed by clinic staff. PDFs use the saved
              check-up date and current patient details.
            </p>
            {downloadError && (
              <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {downloadError}
              </p>
            )}
            {downloadingId && (
              <p role="status" className="mb-2 text-xs text-sky-700">
                Preparing certificate PDF…
              </p>
            )}
            {records.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      {[
                        "Date / Time",
                        "Status",
                        "Temp (°C)",
                        "BP (mmHg)",
                        "BPM",
                        "SpO₂ (%)",
                        "Height (cm)",
                        "Weight (kg)",
                      ].map((label) => (
                        <th key={label} scope="col" className="px-2 py-3">
                          {label}
                        </th>
                      ))}
                      <th scope="col" className="sticky right-0 bg-slate-50 px-2 py-3">
                        Certificate draft
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((record) => (
                      <tr key={record.id} className="border-b border-slate-100 text-slate-700">
                        <td className="px-2 py-3">
                          {new Date(record.created_at).toLocaleString()}
                        </td>
                        <td className="px-2">{record.completed_at ? "Complete" : "In progress"}</td>
                        <td className="px-2">{record.temperature ?? "—"}</td>
                        <td className="px-2">{historyBloodPressure(record)}</td>
                        <td className="px-2">{record.heart_rate ?? "—"}</td>
                        <td className="px-2">{record.spo2 ?? "—"}</td>
                        <td className="px-2">{record.height ?? "—"}</td>
                        <td className="px-2">{record.weight ?? "—"}</td>
                        <td className="sticky right-0 bg-white px-2 py-2">
                          <button
                            onClick={() => downloadCheckup(record)}
                            disabled={downloadingId !== null || saving || editing}
                            aria-label={`Download certificate draft for check-up on ${new Date(record.created_at).toLocaleString()}`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 px-3 py-2 font-semibold text-sky-700 hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-sky-600 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {downloadingId === record.id ? (
                              <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <Download size={14} aria-hidden="true" />
                            )}
                            {downloadingId === record.id ? "Preparing…" : "Download PDF"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {loading && (
              <p role="status" className="py-4 text-sm text-slate-500">
                Loading measurement history…
              </p>
            )}
            {error && (
              <div role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {error}
                <button
                  onClick={() => setRetry((value) => value + 1)}
                  disabled={loading}
                  className="ml-3 font-semibold underline disabled:opacity-50"
                >
                  Retry
                </button>
              </div>
            )}
            {!loading && !error && !records.length && (
              <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
                No saved measurements for this patient yet.
              </p>
            )}
            {!loading && !error && hasMore && (
              <button
                onClick={() => {
                  setLoading(true);
                  setPage((value) => value + 1);
                }}
                className="mt-3 rounded-lg bg-sky-50 px-4 py-2 text-sm font-semibold text-sky-700"
              >
                Load older measurements
              </button>
            )}
          </section>
        </div>
        <div className="flex shrink-0 justify-between gap-3 border-t border-slate-200 px-5 py-3">
          <button
            disabled={saving}
            onClick={onClose}
            className="rounded-xl bg-slate-100 px-5 py-2 text-sm font-medium disabled:opacity-50"
          >
            Close
          </button>
          {onDelete && !editing && (
            <button
              onClick={onDelete}
              className="rounded-xl bg-red-50 px-4 py-2 text-sm font-medium text-red-700"
            >
              Remove local entry
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
