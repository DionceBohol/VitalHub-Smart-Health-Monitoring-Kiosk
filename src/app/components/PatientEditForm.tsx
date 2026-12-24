import { patientRoles } from "../lib/patientRoles";
import { useState, type FormEvent } from "react";
import type { StoredPatient } from "../lib/patientQr";
import { departmentOptions } from "../lib/patientRecordsView";
import { updatePatient } from "../lib/patientUpdate";
import { formatPhoneNumber } from "../lib/registrationFormatting";
import { adminSupabase as supabase } from "../lib/adminAuth";
import CourseSelect from "./CourseSelect";

export default function PatientEditForm({
  patient,
  saving,
  onBusy,
  onCancel,
  onSaved,
}: {
  patient: StoredPatient;
  saving: boolean;
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: (patient: StoredPatient, cacheWarning: boolean) => void;
}) {
  const [draft, setDraft] = useState({
    name: patient.name,
    email: patient.email,
    dob: patient.dob,
    contact: patient.contact || "",
    gender: patient.gender || "",
    role: patient.role || "",
    department: patient.department?.trim() || "",
  });
  const [error, setError] = useState("");
  const change = (field: keyof typeof draft, value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    onBusy(true);
    setError("");
    try {
      const result = await updatePatient(supabase, localStorage, patient, draft);
      onSaved(result.patient, result.cacheWarning);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to save changes. Please retry.");
    } finally {
      onBusy(false);
    }
  };
  const inputClass =
    "mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:outline-sky-500";
  return (
    <form onSubmit={submit} aria-label="Edit patient information">
      <h3 className="mb-2 text-lg font-bold text-slate-800">Edit patient information</h3>
      <p className="mb-4 text-sm text-slate-600">
        Patient ID: <strong>{patient.patientId}</strong> (fixed to preserve measurement history).
        Their existing QR code will keep working.
      </p>
      <fieldset disabled={saving} className="grid min-w-0 gap-4 sm:grid-cols-2 disabled:opacity-60">
        <label className="text-sm font-semibold text-slate-700">
          Role
          <select
            value={draft.role}
            onChange={(e) => change("role", e.target.value)}
            className={inputClass}
          >
            <option value="">Not specified</option>
            {patientRoles.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
          Full name *
          <input
            autoFocus
            required
            value={draft.name}
            onChange={(e) => change("name", e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="text-sm font-semibold text-slate-700 sm:col-span-2">
          Email address *
          <input
            type="email"
            required
            value={draft.email}
            onChange={(e) => change("email", e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Contact number
          <input
            type="tel"
            value={draft.contact}
            onChange={(e) => change("contact", formatPhoneNumber(e.target.value))}
            placeholder="0912 345 6789"
            className={inputClass}
          />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Date of birth *
          <input
            type="date"
            required
            value={draft.dob}
            onChange={(e) => change("dob", e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="text-sm font-semibold text-slate-700">
          Gender
          <select
            value={draft.gender}
            onChange={(e) => change("gender", e.target.value)}
            className={inputClass}
          >
            <option value="">Not specified</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            {draft.gender && !["male", "female"].includes(draft.gender) && (
              <option value={draft.gender}>{draft.gender}</option>
            )}
          </select>
        </label>
        <div className="min-w-0">
          <label htmlFor="edit-patient-course" className="text-sm font-semibold text-slate-700">
            Department / Course *
          </label>
          <CourseSelect
            id="edit-patient-course"
            required
            disabled={saving}
            value={draft.department}
            onChange={(value) => change("department", value)}
            options={departmentOptions([patient])}
            className={inputClass}
          />
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className="rounded-lg bg-slate-100 px-4 py-2 text-slate-700 disabled:opacity-50"
        >
          Cancel editing
        </button>
      </div>
    </form>
  );
}
