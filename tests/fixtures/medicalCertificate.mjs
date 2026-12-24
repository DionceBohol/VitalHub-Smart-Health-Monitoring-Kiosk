// Synthetic data only: never use a real patient's details for PDF previews/tests.
export const certificatePatient = {
  version: 1,
  type: "vitalhub.patient",
  name: "María Peña Santos (Sample Only)",
  patientId: "2099-000001",
  email: "sample@example.invalid",
  dob: "2004-10-10",
  gender: "female",
  department: "BS Computer Science",
  contact: "",
  qrId: "SAMPLE-ONLY",
  registeredAt: "2026-01-01T00:00:00Z",
};
export const certificateRecord = {
  id: "00000000-0000-4000-8000-000000000001",
  created_at: "2026-10-09T16:30:45Z",
  completed_at: "2026-10-09T16:34:00Z",
  temperature: 36.7,
  systolic: 119,
  diastolic: 78,
  heart_rate: 73,
  spo2: 98,
  height: 164.5,
  weight: 58.2,
};
