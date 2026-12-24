import { normalizePatientIdentityFields } from "./patientIdentityMigration";
import { supabase } from "./supabase";
import { lookupPatient } from "./patientLookup";
import { registerPatient } from "./patientRegistration";

export type PatientQrData = {
  version: 1;
  type: "vitalhub.patient";
  name: string;
  patientId: string;
  email: string;
  dob: string;
};

export type StoredPatient = PatientQrData & {
  qrId: string;
  registeredAt: string;
  contact?: string;
  gender?: string;
  role?: string;
  department?: string;
};

// Base32 makes the payload scanner-friendly. Anyone with the code can read its patient details.
const QR_PREFIX = "VHP";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function toBase32(value: string) {
  const bytes = new TextEncoder().encode(value);
  let result = "";
  let buffer = 0;
  let bits = 0;

  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      result += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) result += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return result;
}

function fromBase32(value: string) {
  let buffer = 0;
  let bits = 0;
  const bytes: number[] = [];
  for (const character of value.toUpperCase()) {
    const index = BASE32_ALPHABET.indexOf(character);
    if (index === -1) return null;
    buffer = (buffer << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

function validPatientQr(parsed: unknown): PatientQrData | null {
  const patient = normalizePatientIdentityFields(parsed) as Partial<PatientQrData> | null;
  if (
    patient &&
    patient.version === 1 &&
    patient.type === "vitalhub.patient" &&
    typeof patient.name === "string" &&
    typeof patient.patientId === "string" &&
    typeof patient.email === "string" &&
    typeof patient.dob === "string"
  )
    return patient as PatientQrData;
  return null;
}

export function createPatientQrPayload(patient: Omit<PatientQrData, "version" | "type">) {
  // Uppercase Base32 deliberately uses only A-Z and 2-7. It avoids JSON
  // punctuation, which USB scanners can corrupt when the Pi uses a non-US
  // keyboard layout.
  return (
    QR_PREFIX +
    toBase32(
      JSON.stringify({ version: 1, type: "vitalhub.patient", ...patient } satisfies PatientQrData),
    )
  );
}

export function parsePatientQrPayload(value: string): PatientQrData | null {
  const scannedValue = value.trim();
  if (scannedValue.toUpperCase().startsWith(QR_PREFIX)) {
    const decoded = fromBase32(scannedValue.slice(QR_PREFIX.length));
    if (!decoded) return null;
    try {
      return validPatientQr(JSON.parse(decoded));
    } catch {
      return null;
    }
  }

  // Supports QR codes produced before the scanner-safe format was introduced.
  try {
    return validPatientQr(JSON.parse(scannedValue));
  } catch {
    // Regular barcodes are not JSON.
  }
  return null;
}

export function storePatient(patient: StoredPatient) {
  localStorage.setItem(`vitalhub.patient.${patient.patientId}`, JSON.stringify(patient));
}

/** Register a new patient without replacing an existing record. */
export async function savePatient(patient: StoredPatient) {
  const { adminSupabase } = await import("./adminAuth");
  if (!adminSupabase) throw new Error("Admin login is required to register patients.");
  return registerPatient(adminSupabase, localStorage, patient);
}

/** Resolve the stable Patient ID so already-issued QR codes survive profile edits. */
export async function findRegisteredPatient(
  qrPatient: PatientQrData,
): Promise<StoredPatient | null> {
  return lookupPatient(supabase, localStorage, qrPatient.patientId);
}
