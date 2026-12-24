import type { StoredPatient } from "./patientQr";

export const DEPARTMENTS = [
  "BS Computer Science",
  "BS Information Technology",
  "BS Computer Engineering",
  "BS Multimedia & Arts",
  "BS Tourism Management",
  "BS Hospitality Management",
  "BS Accountancy",
  "BS Business Administration – Financial Management",
  "BS Business Administration – Marketing Management",
  "BS Business Administration – Operations Management",
  "Diploma in Information Technology",
  "Diploma in Hospitality Technology",
  "Accountancy, Business & Management (ABM) Strand",
  "General Academic Strand (GAS)",
  "Humanities & Social Sciences (HUMSS) Strand",
  "Science, Technology, Engineering & Mathematics (STEM) Strand",
  "Information and Communications Technology (ICT) Strand",
  "Faculty and Staff",
];
export const UNSPECIFIED_DEPARTMENT = "__unspecified__";

export function departmentOptions(patients: StoredPatient[]) {
  return [
    ...new Set([
      ...DEPARTMENTS,
      ...patients.map((p) => p.department?.trim()).filter((v): v is string => Boolean(v)),
    ]),
  ];
}

export function filterPatients(patients: StoredPatient[], department: string) {
  if (!department) return patients;
  return patients.filter((p) =>
    department === UNSPECIFIED_DEPARTMENT
      ? !p.department?.trim()
      : p.department?.trim() === department,
  );
}

const nameOrder = new Intl.Collator("en", { sensitivity: "base", numeric: true });
const searchText = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/** Search the whole loaded registry, combine with course selection, then sort a copy. */
export function searchPatientRecords(patients: StoredPatient[], department: string, query: string) {
  const term = searchText(query);
  return filterPatients(patients, department)
    .filter(
      (patient) =>
        !term ||
        [patient.name, patient.email, patient.patientId].some((value) =>
          searchText(value).includes(term),
        ),
    )
    .sort(
      (a, b) =>
        nameOrder.compare(searchText(a.name), searchText(b.name)) ||
        nameOrder.compare(a.patientId, b.patientId),
    );
}

export function readLocalPatients(
  storage: Pick<Storage, "length" | "key" | "getItem">,
): StoredPatient[] {
  const patients = new Map<string, StoredPatient>();
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith("vitalhub.patient.")) continue;
    try {
      const p = JSON.parse(storage.getItem(key) || "null");
      if (
        p &&
        ["patientId", "name", "email", "dob", "qrId", "registeredAt"].every(
          (field) => typeof p[field] === "string",
        ) &&
        p.patientId
      ) {
        patients.set(p.patientId, {
          ...p,
          department: typeof p.department === "string" ? p.department : undefined,
        });
      }
    } catch {
      /* Ignore invalid local entries. */
    }
  }
  return [...patients.values()].sort(
    (a, b) => Date.parse(b.registeredAt) - Date.parse(a.registeredAt),
  );
}
