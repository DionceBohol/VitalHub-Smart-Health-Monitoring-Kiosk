import { adminDisplayName } from "../lib/adminIdentity";
import { patientRoles, isPatientRole } from "../lib/patientRoles";
import { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import { createPatientQrPayload, savePatient } from "../lib/patientQr";
import { DEPARTMENTS } from "../lib/patientRecordsView";
import CourseSelect from "../components/CourseSelect";
import { adminSupabase, logoutAdmin } from "../lib/adminAuth";
import {
  STUDENT_EMAIL_SUFFIX,
  emailUsername,
  studentEmail,
  validEmailUsername,
  formatSchoolId,
  formatPhoneNumber,
} from "../lib/registrationFormatting";
import {
  LayoutDashboard,
  UserPlus,
  Users,
  QrCode,
  BarChart2,
  LogOut,
  Bell,
  ChevronDown,
  Download,
  Printer,
  Mail,
  CheckCircle2,
  X,
  Activity,
  User,
} from "lucide-react";

const NAV_ITEMS = [
  { icon: LayoutDashboard, label: "Dashboard", path: "/" },
  { icon: Users, label: "Patient Records", path: "/admin/records" },
  { icon: UserPlus, label: "Register a Patient", path: "/admin/qr", active: true },
  { icon: BarChart2, label: "Reports", path: "/admin/reports" },
];

interface FormData {
  firstName: string;
  middleName: string;
  lastName: string;
  patientId: string;
  email: string;
  contact: string;
  dob: string;
  gender: string;
  role: string;
  department: string;
}

const EMPTY_FORM: FormData = {
  firstName: "",
  middleName: "",
  lastName: "",
  patientId: "",
  email: "",
  contact: "",
  dob: "",
  gender: "",
  role: "",
  department: "",
};

interface QRResult {
  qrId: string;
  dataUrl: string;
  name: string;
  patientId: string;
  timestamp: string;
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <span className="tabular-nums font-mono text-sm text-slate-500">
      {now.toLocaleDateString("en-US", {
        weekday: "short",
        year: "numeric",
        month: "short",
        day: "numeric",
      })}{" "}
      &nbsp;
      {now.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })}
    </span>
  );
}

export default function PatientRegistration() {
  const [adminName, setAdminName] = useState("…");
  useEffect(() => {
    let active = true;
    async function loadAdminName() {
      try {
        const result = await adminSupabase?.auth.getUser();
        const email = result?.error ? undefined : result?.data.user?.email;
        if (active) setAdminName(adminDisplayName(email));
      } catch {
        if (active) setAdminName("Staff");
      }
    }
    void loadAdminName();
    return () => {
      active = false;
    };
  }, []);
  const [form, setForm] = useState<FormData>(EMPTY_FORM);
  const [qrResult, setQrResult] = useState<QRResult | null>(null);
  const [toast, setToast] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [isRegistering, setIsRegistering] = useState(false);
  const [registrationWarning, setRegistrationWarning] = useState("");
  const registrationInFlight = useRef(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleChange = (field: keyof FormData, value: string) => {
    let formatted = value;
    if (field === "patientId") formatted = formatSchoolId(value);
    if (field === "contact") formatted = formatPhoneNumber(value);
    if (field === "email") formatted = emailUsername(value);
    setForm((previous) => ({ ...previous, [field]: formatted }));
  };

  const handleGenerate = async () => {
    // Block double taps before React renders the disabled button.
    if (!isFormValid || registrationInFlight.current) return;
    registrationInFlight.current = true;
    setIsRegistering(true);
    setQrResult(null);
    setToast(false);
    setRegistrationWarning("");
    setQrError(null);
    try {
      const email = studentEmail(form.email);
      const qrId = `VH-${Date.now().toString(36).toUpperCase()}-${form.patientId.slice(-4).toUpperCase()}`;
      const name = [form.firstName, form.middleName, form.lastName]
        .map((value) => value.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ");
      const payload = createPatientQrPayload({
        name,
        patientId: form.patientId,
        email,
        dob: form.dob,
      });
      const dataUrl = await QRCode.toDataURL(payload, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 600,
        color: { dark: "#1a2744", light: "#ffffff" },
      });
      const registration = await savePatient({
        version: 1,
        type: "vitalhub.patient",
        name,
        patientId: form.patientId,
        email,
        dob: form.dob,
        qrId,
        registeredAt: new Date().toISOString(),
        contact: form.contact,
        gender: form.gender,
        role: form.role,
        department: form.department,
      });
      if (registration.cacheWarning)
        setRegistrationWarning(
          "Patient saved to the shared database, but this browser could not store an offline copy.",
        );
      setQrResult({
        qrId,
        dataUrl,
        name,
        patientId: form.patientId,
        timestamp: new Date().toLocaleString(),
      });
      setToast(true);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => setToast(false), 4500);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      setQrError(message);
    } finally {
      registrationInFlight.current = false;
      setIsRegistering(false);
    }
  };

  const handleClear = () => {
    setForm(EMPTY_FORM);
    setQrResult(null);
    setQrError(null);
    setRegistrationWarning("");
    setToast(false);
  };

  const isFormValid =
    form.firstName.trim() &&
    form.lastName.trim() &&
    /^\d{4}-\d+$/.test(form.patientId) &&
    form.dob &&
    form.department.trim() &&
    isPatientRole(form.role) &&
    validEmailUsername(form.email);

  return (
    <div className="patient-registration flex h-screen bg-slate-50 font-sans overflow-hidden">
      {/* ── Sidebar ─────────────────────────────────────────── */}
      <aside className="w-64 shrink-0 bg-[#0f2557] flex flex-col shadow-xl z-10">
        {/* Logo */}
        <div className="flex items-center gap-3 px-6 py-5 border-b border-white/10">
          <div className="w-9 h-9 rounded-xl bg-sky-400 flex items-center justify-center shadow">
            <Activity className="w-5 h-5 text-white" strokeWidth={2.5} />
          </div>
          <div>
            <p className="text-white font-bold text-base leading-tight tracking-tight">VitalHub</p>
            <p className="text-sky-300 text-[10px] leading-none tracking-widest uppercase">
              Admin Portal
            </p>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map(({ icon: Icon, label, path, active: isActive }) => {
            return (
              <a
                key={label}
                href={path}
                onClick={(e) => {
                  if (isActive) e.preventDefault();
                }}
                className={`flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 ${
                  isActive
                    ? "bg-sky-500 text-white shadow-md shadow-sky-900/30"
                    : "text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="w-4.5 h-4.5 shrink-0" size={18} />
                {label}
                {isActive && <span className="ml-auto w-1.5 h-1.5 rounded-full bg-sky-200" />}
              </a>
            );
          })}
        </nav>

        {/* Logout */}
        <div className="px-3 pb-5 border-t border-white/10 pt-4">
          <button
            onClick={() => void logoutAdmin()}
            className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:bg-red-500/20 hover:text-red-300 transition-all w-full"
          >
            <LogOut size={18} />
            Logout
          </button>
        </div>
      </aside>

      {/* ── Main ────────────────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-6 shrink-0 shadow-sm z-10">
          <div>
            <h1 className="text-lg font-bold text-slate-800 leading-tight">Patient Registration</h1>
            <p className="text-xs text-slate-400 font-normal">
              Register a new patient and generate their QR code
            </p>
          </div>
          <div className="flex items-center gap-4">
            <div className="registration-clock">
              <Clock />
            </div>
            <button className="relative w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center hover:bg-slate-200 transition-colors">
              <Bell size={16} className="text-slate-500" />
              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-sky-500" />
            </button>
            <button className="flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-full hover:bg-slate-100 transition-colors">
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center">
                <User size={15} className="text-white" />
              </div>
              <span
                title={adminName}
                className="max-w-40 truncate text-sm font-medium text-slate-700"
              >
                {adminName}
              </span>
              <ChevronDown size={14} className="text-slate-400" />
            </button>
          </div>
        </header>

        {/* Content area */}
        <main className="registration-main flex-1 overflow-y-auto p-6">
          <div className="registration-columns flex gap-6 items-start">
            {/* ── Registration Form Card ───────────────────── */}
            <div className="registration-card flex-1 min-w-0 bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              {/* Card header */}
              <div className="registration-card-heading px-7 py-5 border-b border-slate-100 flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-50 flex items-center justify-center">
                  <UserPlus size={18} className="text-sky-600" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-800">New Patient Registration</h2>
                  <p className="text-xs text-slate-400">Fill in the patient details below</p>
                </div>
              </div>

              <fieldset
                disabled={isRegistering}
                aria-busy={isRegistering}
                className="registration-fields min-w-0 px-7 py-6 space-y-5"
              >
                {/* Row 1 */}
                <div className="grid grid-cols-3 gap-4">
                  <Field label="First Name" required>
                    <input
                      type="text"
                      placeholder="e.g. Maria"
                      value={form.firstName}
                      onChange={(e) => handleChange("firstName", e.target.value)}
                      className="input-field"
                    />
                  </Field>
                  <Field label="Middle Name">
                    <input
                      type="text"
                      placeholder="e.g. Santos"
                      value={form.middleName}
                      onChange={(e) => handleChange("middleName", e.target.value)}
                      className="input-field"
                    />
                  </Field>
                  <Field label="Last Name" required>
                    <input
                      type="text"
                      placeholder="e.g. Dela Cruz"
                      value={form.lastName}
                      onChange={(e) => handleChange("lastName", e.target.value)}
                      className="input-field"
                    />
                  </Field>
                </div>

                {/* Row 2 */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Field label="Patient ID / Faculty ID / Staff ID" required>
                    <input
                      type="text"
                      placeholder="e.g. 2024-10042"
                      inputMode="numeric"
                      value={form.patientId}
                      onChange={(e) => handleChange("patientId", e.target.value)}
                      className="input-field font-mono"
                    />
                  </Field>
                  <Field label="Role" required>
                    <select
                      aria-label="Role"
                      required
                      value={form.role}
                      onChange={(e) => handleChange("role", e.target.value)}
                      className="input-field appearance-none"
                    >
                      <option value="">Select role</option>
                      {patientRoles.map(({ value, label }) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Email Address" required>
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        aria-label="Email Address"
                        aria-describedby="registration-email-example student-email-suffix"
                        placeholder=" "
                        value={form.email}
                        onChange={(e) => handleChange("email", e.target.value)}
                        className="input-field peer"
                      />
                      <span
                        id="registration-email-example"
                        className="input-field pointer-events-none absolute inset-0 hidden items-center peer-placeholder-shown:flex"
                        style={{
                          background: "transparent",
                          borderColor: "transparent",
                          color: "#64748b",
                        }}
                      >
                        <span>
                          e.g. marian.(<em>role</em>)
                        </span>
                      </span>
                    </div>
                    <span
                      id="student-email-suffix"
                      className="break-all text-xs font-medium text-slate-600"
                    >
                      {STUDENT_EMAIL_SUFFIX} (added automatically)
                    </span>
                  </Field>
                </div>

                {/* Row 3 */}
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Contact Number">
                    <input
                      type="tel"
                      placeholder="e.g. 0912 345 6789"
                      inputMode="numeric"
                      value={form.contact}
                      onChange={(e) => handleChange("contact", e.target.value)}
                      className="input-field font-mono"
                    />
                  </Field>
                  <Field label="Date of Birth" required>
                    <input
                      type="date"
                      value={form.dob}
                      onChange={(e) => handleChange("dob", e.target.value)}
                      className="input-field"
                    />
                  </Field>
                </div>

                {/* Row 4 */}
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Gender">
                    <select
                      value={form.gender}
                      onChange={(e) => handleChange("gender", e.target.value)}
                      className="input-field appearance-none"
                    >
                      <option value="">Select gender</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                    </select>
                  </Field>
                  <Field label="Department / Course" required>
                    <CourseSelect
                      required
                      disabled={isRegistering}
                      value={form.department}
                      onChange={(value) => handleChange("department", value)}
                      options={DEPARTMENTS}
                      className="input-field"
                    />
                  </Field>
                </div>

                {/* Actions */}
                <div className="registration-actions flex gap-3 pt-2">
                  <button
                    onClick={handleGenerate}
                    disabled={!isFormValid || isRegistering}
                    className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold transition-all duration-150 ${
                      isFormValid && !isRegistering
                        ? "bg-sky-600 hover:bg-sky-700 text-white shadow-md shadow-sky-200 active:scale-[0.98]"
                        : "bg-slate-100 text-slate-400 cursor-not-allowed"
                    }`}
                  >
                    <QrCode size={17} />
                    {isRegistering ? "Checking and registering…" : "Generate QR Code"}
                  </button>
                  <button
                    onClick={handleClear}
                    className="px-6 py-3 rounded-xl text-sm font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all duration-150 active:scale-[0.98]"
                  >
                    Clear Form
                  </button>
                </div>
                {qrError && (
                  <p role="alert" className="text-sm font-medium text-red-600">
                    {qrError}
                  </p>
                )}
                {registrationWarning && (
                  <p role="status" className="text-sm font-medium text-amber-700">
                    {registrationWarning}
                  </p>
                )}
              </fieldset>
            </div>

            {/* ── QR Result Card ───────────────────────────── */}
            <div
              className={`registration-qr w-72 shrink-0 transition-all duration-500 ${
                qrResult ? "opacity-100 translate-y-0" : "hidden"
              }`}
            >
              {qrResult && (
                <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                  {/* Header */}
                  <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 flex items-center justify-center">
                      <QrCode size={16} className="text-emerald-600" />
                    </div>
                    <div>
                      <h3 className="text-xs font-semibold text-slate-800">Generated QR Code</h3>
                      <p className="text-[10px] text-slate-400">Ready to distribute</p>
                    </div>
                  </div>

                  <div className="px-5 py-5 flex flex-col items-center gap-5">
                    {/* QR visual */}
                    <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-sm">
                      <img
                        src={qrResult.dataUrl}
                        alt={`QR code for ${qrResult.patientId}`}
                        className="w-[180px] h-[180px] rounded-sm"
                      />
                    </div>

                    {/* Info */}
                    <div className="w-full space-y-2.5 text-sm">
                      <InfoRow label="QR ID" value={qrResult.qrId} mono />
                      <InfoRow label="Patient Name" value={qrResult.name} />
                      <InfoRow label="Patient ID" value={qrResult.patientId} mono />
                      <InfoRow label="Generated" value={qrResult.timestamp} small />
                      <div className="flex items-center justify-between pt-0.5">
                        <span className="text-slate-400 text-xs">Status</span>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-xs font-semibold border border-emerald-200">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          Registered
                        </span>
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div className="w-full space-y-2">
                      <button
                        onClick={() => {
                          const link = document.createElement("a");
                          link.href = qrResult.dataUrl;
                          link.download = `${qrResult.qrId}.png`;
                          link.click();
                        }}
                        className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors shadow-sm"
                      >
                        <Download size={14} />
                        Download QR
                      </button>
                      <button className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors">
                        <Printer size={14} />
                        Print QR
                      </button>
                      <button className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors">
                        <Mail size={14} />
                        Send via Email
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Placeholder when no QR yet */}
              {!qrResult && (
                <div className="bg-white rounded-2xl shadow-sm border border-dashed border-slate-300 h-80 flex flex-col items-center justify-center gap-3 text-center px-6">
                  <div className="w-14 h-14 rounded-2xl bg-slate-50 flex items-center justify-center">
                    <QrCode size={24} className="text-slate-300" />
                  </div>
                  <p className="text-sm text-slate-400 font-medium">QR code will appear here</p>
                  <p className="text-xs text-slate-300">Fill in the form and click Generate</p>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>

      {/* ── Toast Notification ─────────────────────────────── */}
      <div
        className={`fixed bottom-6 right-6 z-50 transition-all duration-500 ${
          toast ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4 pointer-events-none"
        }`}
      >
        <div className="flex items-start gap-3 bg-white border border-emerald-200 rounded-2xl shadow-xl px-5 py-4 max-w-sm">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center shrink-0 mt-0.5">
            <CheckCircle2 size={18} className="text-emerald-600" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-slate-800">Registration Successful</p>
            <p className="text-xs text-slate-500 mt-0.5 leading-snug">
              Patient successfully registered. QR Code generated and ready to send.
            </p>
          </div>
          <button
            onClick={() => setToast(false)}
            className="text-slate-400 hover:text-slate-600 transition-colors mt-0.5"
          >
            <X size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="registration-field flex flex-col gap-1.5">
      <label className="text-xs font-semibold text-slate-600 tracking-wide">
        {label}
        {required && <span className="text-red-400 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

function InfoRow({
  label,
  value,
  mono,
  small,
}: {
  label: string;
  value: string;
  mono?: boolean;
  small?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-slate-400 text-xs shrink-0">{label}</span>
      <span
        className={`text-slate-800 text-right truncate ${
          mono ? "font-mono text-xs" : small ? "text-[10px]" : "text-xs font-medium"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
