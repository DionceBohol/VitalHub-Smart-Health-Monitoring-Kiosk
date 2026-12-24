import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Users, UserPlus, X, Eye, Search } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import PatientDetails from "../components/PatientDetails";
import CourseSelect from "../components/CourseSelect";
import type { StoredPatient } from "../lib/patientQr";
import { adminSupabase as supabase } from "../lib/adminAuth";
import { loadSharedPatients } from "../lib/patientRecords";
import {
  departmentOptions,
  searchPatientRecords,
  readLocalPatients,
  UNSPECIFIED_DEPARTMENT,
} from "../lib/patientRecordsView";

export default function PatientRecords() {
  const navigate = useNavigate();
  const [patients, setPatients] = useState<StoredPatient[]>([]);
  const [department, setDepartment] = useState("");
  const [search, setSearch] = useState("");
  const [selectedPatient, setSelectedPatient] = useState<StoredPatient | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const load = async () => {
      try {
        const records = supabase
          ? await loadSharedPatients(supabase, controller.signal)
          : readLocalPatients(localStorage);
        if (active) setPatients(records);
      } catch {
        if (active)
          setError(
            "Unable to load patient records. Check your connection and database access, then retry.",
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
  }, [reload]);
  const visiblePatients = useMemo(
    () => searchPatientRecords(patients, department, search),
    [patients, department, search],
  );

  const deletePatient = (patient: StoredPatient) => {
    if (supabase) return;
    // Preserve the existing local-only deletion; this does not delete Supabase records.
    if (
      !window.confirm(
        `Remove ${patient.name} from this browser's patient list? Saved Supabase records and measurements will not be deleted.`,
      )
    )
      return;
    localStorage.removeItem(`vitalhub.patient.${patient.patientId}`);
    setPatients((current) => current.filter((p) => p.patientId !== patient.patientId));
    setSelectedPatient(null);
  };

  return (
    <KioskLayout>
      <div className="flex max-h-full flex-col rounded-3xl bg-white p-6 shadow-xl">
        <div className="-mx-6 -mt-6 mb-4 shrink-0 rounded-t-3xl bg-[#0f2557] p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-white">Patient Records</h1>
              <p className="text-sm text-sky-100">
                {loading
                  ? "Loading patient records…"
                  : error
                    ? "Patient list unavailable"
                    : `${patients.length} ${patients.length === 1 ? "patient" : "patients"} registered${supabase ? "" : " on this browser"}`}
              </p>
            </div>
            <button
              onClick={() => navigate("/admin/qr")}
              className="flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-3 text-sm font-medium text-white hover:bg-sky-700"
            >
              <UserPlus size={16} /> Register New Patient
            </button>
          </div>
          {!supabase && (
            <p className="mb-3 text-sm text-amber-200">
              Shared patient records are not configured. Showing this browser's local entries only.
            </p>
          )}
          {error && (
            <div role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">
              {error}
              <button
                onClick={() => setReload((value) => value + 1)}
                className="ml-3 font-semibold underline"
              >
                Retry
              </button>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 basis-72">
              <label htmlFor="patient-search" className="mb-1 block text-sm font-medium text-white">
                Search patients
              </label>
              <div className="relative">
                <Search
                  aria-hidden="true"
                  size={18}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  id="patient-search"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Name, school email, or Patient ID"
                  autoComplete="off"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-10 pr-3 text-sm text-slate-800 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200"
                />
              </div>
            </div>
            <div className="w-full min-w-0 sm:w-96">
              <label
                htmlFor="department-filter"
                className="mb-1 block text-sm font-medium text-white"
              >
                Department / Course
              </label>
              <CourseSelect
                id="department-filter"
                value={department}
                onChange={setDepartment}
                allOption
                options={[...departmentOptions(patients), UNSPECIFIED_DEPARTMENT]}
                className="rounded-lg border-slate-300 bg-white px-3 py-2 text-sm"
              />
            </div>
            {(department || search) && (
              <button
                onClick={() => {
                  setDepartment("");
                  setSearch("");
                }}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-sky-200 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-300"
              >
                Clear filters
              </button>
            )}
            <p role="status" className="py-2 text-sm text-sky-100">
              {loading
                ? "Loading…"
                : error
                  ? "Could not refresh patient records"
                  : `Showing ${visiblePatients.length} of ${patients.length} patients · Name A–Z`}
            </p>
            <button
              onClick={() => setReload((value) => value + 1)}
              disabled={loading}
              className="rounded-lg px-3 py-2 text-sm font-semibold text-sky-200 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-sky-300 disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
        </div>
        {!visiblePatients.length ? (
          !loading &&
          !error && (
            <div className="rounded-2xl bg-slate-50 p-8 text-center text-slate-500">
              <Users className="mx-auto mb-3 h-10 w-10 text-slate-400" />
              <p>
                {patients.length
                  ? "No patients match your search and department / course filters."
                  : "No patient records yet."}
              </p>
            </div>
          )
        ) : (
          <div className="min-h-0 overflow-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white text-xs text-slate-600">
                <tr>
                  {[
                    "Name",
                    "Patient ID",
                    "Department / Course",
                    "Email",
                    "DOB",
                    "Registered",
                    "Actions",
                  ].map((label) => (
                    <th
                      key={label}
                      aria-sort={label === "Name" ? "ascending" : undefined}
                      className="whitespace-nowrap border-b border-slate-200 px-3 py-3 first:pl-0"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visiblePatients.map((patient) => (
                  <tr
                    key={patient.patientId}
                    className="border-b border-slate-100 hover:bg-slate-50"
                  >
                    <td className="min-w-40 py-3 pr-3">
                      <button
                        onClick={() => setSelectedPatient(patient)}
                        className="text-left font-semibold text-sky-700 underline decoration-sky-200 underline-offset-4 hover:text-sky-900"
                      >
                        {patient.name}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 font-mono text-slate-600">
                      {patient.patientId}
                    </td>
                    <td className="min-w-40 px-3 text-slate-600">
                      {patient.department?.trim() || "Not specified"}
                    </td>
                    <td className="px-3 text-slate-500">{patient.email}</td>
                    <td className="whitespace-nowrap px-3 text-slate-500">{patient.dob}</td>
                    <td className="px-3 text-slate-500">
                      {new Date(patient.registeredAt).toLocaleDateString()}
                    </td>
                    <td className="px-3">
                      <div className="flex gap-1">
                        <button
                          onClick={() => setSelectedPatient(patient)}
                          aria-label={`View QR code and history for ${patient.name}`}
                          className="rounded-lg p-2 text-sky-600 hover:bg-sky-50"
                        >
                          <Eye size={18} />
                        </button>
                        {!supabase && (
                          <button
                            onClick={() => deletePatient(patient)}
                            aria-label={`Remove ${patient.name} from this browser`}
                            className="rounded-lg p-2 text-red-600 hover:bg-red-50"
                          >
                            <X size={18} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {selectedPatient && (
        <PatientDetails
          key={selectedPatient.patientId}
          patient={selectedPatient}
          onClose={() => setSelectedPatient(null)}
          onUpdate={(updated) => {
            setPatients((current) =>
              current.map((patient) =>
                patient.patientId === updated.patientId ? updated : patient,
              ),
            );
            setSelectedPatient(updated);
          }}
          onDelete={supabase ? undefined : () => deletePatient(selectedPatient)}
        />
      )}
    </KioskLayout>
  );
}
