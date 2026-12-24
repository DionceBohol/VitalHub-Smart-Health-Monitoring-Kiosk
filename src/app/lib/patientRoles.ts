// Patient roles describe school affiliation. Admin access is checked separately.
export const patientRoles = [
  { value: "student", label: "Student" },
  { value: "faculty", label: "Faculty" },
  { value: "staff", label: "Staff" },
] as const;

export function isPatientRole(value: unknown): value is (typeof patientRoles)[number]["value"] {
  return patientRoles.some((role) => role.value === value);
}
