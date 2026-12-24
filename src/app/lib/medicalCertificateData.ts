import type { StoredPatient } from "./patientQr";
import type { PatientMeasurement } from "./patientMeasurementHistory";

const NOT_RECORDED = "Not recorded";
export const CLINIC_TIME_ZONE = "Asia/Manila";

function calendarDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) return null;
  return { year, month, day };
}

/** Age in completed years on the examination date, not on the download date. */
export function calculateAge(dob: string, examinationDate: string): number | null {
  const birth = calendarDate(dob);
  const exam = calendarDate(examinationDate);
  if (!birth || !exam || dob > examinationDate) return null;
  const birthdayPending =
    exam.month < birth.month || (exam.month === birth.month && exam.day < birth.day);
  return exam.year - birth.year - (birthdayPending ? 1 : 0);
}

export function calculateBmi(heightCm: number | null, weightKg: number | null): number | null {
  if (
    typeof heightCm !== "number" ||
    typeof weightKg !== "number" ||
    !Number.isFinite(heightCm) ||
    !Number.isFinite(weightKg) ||
    heightCm <= 0 ||
    weightKg <= 0
  )
    return null;
  const bmi = weightKg / (heightCm / 100) ** 2;
  return Number.isFinite(bmi) ? bmi : null;
}

function recordedNumber(value: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : NOT_RECORDED;
}

function recordedText(value?: string) {
  return value?.normalize("NFC").replace(/\s+/g, " ").trim() || NOT_RECORDED;
}

export function createMedicalCertificateData(patient: StoredPatient, record: PatientMeasurement) {
  const examination = new Date(record.created_at);
  const hasDate = Boolean(record.created_at) && Number.isFinite(examination.getTime());
  const dateParts = hasDate
    ? new Intl.DateTimeFormat("en-CA", {
        timeZone: CLINIC_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(examination)
    : [];
  const part = (name: string) => dateParts.find((p) => p.type === name)?.value || "";
  const examinationDate = hasDate ? `${part("year")}-${part("month")}-${part("day")}` : "";
  const age = calculateAge(patient.dob, examinationDate);
  const bmi = calculateBmi(record.height, record.weight);
  // Mirrored SYS/DIA retain their prototype provenance; storing them in the
  // existing columns must not silently make them clinical certificate values.
  const hasBp =
    !record.bp_prototype &&
    [record.systolic, record.diastolic].some((v) => typeof v === "number" && Number.isFinite(v));
  const safeId = patient.patientId.replace(/[^a-zA-Z0-9_-]/g, "_") || "patient";
  const safeRecordId = record.id.replace(/[^a-zA-Z0-9_-]/g, "_") || "checkup";

  // Only saved readings are exported. Missing BP must never be replaced with
  // cuff pressure, demo constants, or values from a different check-up.
  return {
    name: recordedText(patient.name),
    email: recordedText(patient.email),
    patientId: recordedText(patient.patientId),
    gender: recordedText(patient.gender),
    age: age === null ? "Unavailable" : `${age} years`,
    temperature: recordedNumber(record.temperature),
    bloodPressure: hasBp
      ? `${recordedNumber(record.systolic)} / ${recordedNumber(record.diastolic)} mmHg`
      : NOT_RECORDED,
    heartRate: recordedNumber(record.heart_rate),
    spo2: recordedNumber(record.spo2),
    height: recordedNumber(record.height),
    weight: recordedNumber(record.weight),
    bmi: bmi === null ? NOT_RECORDED : bmi.toFixed(1),
    date: hasDate
      ? examination.toLocaleDateString("en-US", {
          timeZone: CLINIC_TIME_ZONE,
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : NOT_RECORDED,
    time: hasDate
      ? `${examination.toLocaleTimeString("en-US", {
          timeZone: CLINIC_TIME_ZONE,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        })} PHT`
      : NOT_RECORDED,
    status: record.completed_at ? "Complete (unverified)" : "In progress - incomplete",
    recordId: recordedText(record.id),
    filename: `AsianCollege-Draft-${safeId}-${examinationDate || "undated"}-${safeRecordId}.pdf`,
  };
}

export type MedicalCertificateData = ReturnType<typeof createMedicalCertificateData>;
