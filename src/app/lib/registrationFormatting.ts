export const STUDENT_EMAIL_SUFFIX = "@asiancollege.edu.ph";

export function emailUsername(value: string) {
  const trimmed = value.trim();
  return trimmed.toLowerCase().endsWith(STUDENT_EMAIL_SUFFIX)
    ? trimmed.slice(0, -STUDENT_EMAIL_SUFFIX.length)
    : trimmed;
}

export function studentEmail(username: string) {
  const prefix = emailUsername(username);
  return prefix ? `${prefix}${STUDENT_EMAIL_SUFFIX}` : "";
}

export function validEmailUsername(value: string) {
  return /^[a-zA-Z0-9_+-]+(?:\.[a-zA-Z0-9_+-]+)*$/.test(value);
}

export function formatSchoolId(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length > 4 ? `${digits.slice(0, 4)}-${digits.slice(4)}` : digits;
}

export function formatPhoneNumber(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  return [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7)].filter(Boolean).join(" ");
}
