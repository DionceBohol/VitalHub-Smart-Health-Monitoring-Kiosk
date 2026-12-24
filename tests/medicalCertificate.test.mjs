import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import {
  calculateAge,
  calculateBmi,
  createMedicalCertificateData,
} from "../src/app/lib/medicalCertificateData.ts";
import { buildMedicalCertificatePdf } from "../src/app/lib/medicalCertificatePdf.ts";
import {
  certificatePatient as patient,
  certificateRecord as record,
} from "./fixtures/medicalCertificate.mjs";

test("age uses completed years at examination, including before/on birthdays", () => {
  assert.equal(calculateAge("2004-10-10", "2026-10-09"), 21);
  assert.equal(calculateAge("2004-10-10", "2026-10-10"), 22);
  assert.equal(calculateAge("2004-10-10", "2026-10-11"), 22);
  assert.equal(calculateAge("2026-10-10", "2026-10-10"), 0);
});
test("leap birthdays and invalid/missing/future DOB are handled", () => {
  assert.equal(calculateAge("2004-02-29", "2025-02-28"), 20);
  assert.equal(calculateAge("2004-02-29", "2025-03-01"), 21);
  assert.equal(calculateAge("2004-02-29", "2024-02-29"), 20);
  for (const dob of [
    "",
    "2004-02-30",
    "1900-02-29",
    "2026-13-01",
    "2026-00-01",
    "2026-01-00",
    "2027-01-01",
    "2004-2-1",
  ]) {
    assert.equal(calculateAge(dob, "2026-10-10"), null, dob);
  }
  assert.equal(calculateAge("2004-02-27", ""), null);
});
test("BMI uses cm/kg from the same row and rejects absent/nonpositive/nonfinite data", () => {
  assert.equal(calculateBmi(200, 80), 20);
  for (const invalid of [null, 0, -1, NaN, Infinity, undefined]) {
    assert.equal(calculateBmi(invalid, 80), null);
    assert.equal(calculateBmi(200, invalid), null);
  }
});
test("certificate date, time and age use Philippine timezone, not download date", () => {
  const data = createMedicalCertificateData(patient, record);
  assert.equal(data.age, "22 years");
  assert.equal(data.date, "Oct 10, 2026");
  assert.equal(data.time, "12:30:45 AM PHT");
  assert.match(data.filename, /2099-000001-2026-10-10/);
  const older = createMedicalCertificateData(patient, {
    ...record,
    created_at: "2025-10-09T15:59:59Z",
  });
  assert.equal(older.age, "20 years");
  assert.equal(older.date, "Oct 9, 2025");
});
test("the selected row's readings are preserved with no automated clinical assessment", () => {
  const data = createMedicalCertificateData(patient, record);
  assert.equal(data.name, patient.name);
  assert.equal(data.email, patient.email);
  assert.equal(data.patientId, patient.patientId);
  assert.equal(data.gender, "female");
  assert.equal(data.temperature, "36.7");
  assert.equal(data.bloodPressure, "119 / 78 mmHg");
  assert.equal(data.heartRate, "73");
  assert.equal(data.spo2, "98");
  assert.equal(data.height, "164.5");
  assert.equal(data.weight, "58.2");
  assert.equal(data.bmi, "21.5");
  assert.equal(data.status, "Complete (unverified)");
  for (const field of ["diagnosis", "fitness", "signature", "physician", "dateSigned"]) {
    assert.equal(field in data, false);
  }
  const next = createMedicalCertificateData(patient, {
    ...record,
    temperature: 31,
    systolic: null,
    diastolic: null,
  });
  assert.equal(next.temperature, "31"); // Don't silently replace a questionable stored reading.
  assert.equal(next.bloodPressure, "Not recorded");
});
test("incomplete check-ups and partial/missing readings remain explicit", () => {
  const data = createMedicalCertificateData(
    { ...patient, email: "", gender: "", dob: "" },
    {
      ...record,
      completed_at: null,
      temperature: null,
      systolic: 123,
      diastolic: null,
      heart_rate: null,
      spo2: null,
      height: null,
      weight: null,
      created_at: "bad-date",
    },
  );
  assert.equal(data.status, "In progress - incomplete");
  assert.equal(data.bloodPressure, "123 / Not recorded mmHg");
  assert.equal(data.age, "Unavailable");
  for (const field of [
    "email",
    "gender",
    "temperature",
    "heartRate",
    "spo2",
    "height",
    "weight",
    "bmi",
    "date",
    "time",
  ]) {
    assert.equal(data[field], "Not recorded", field);
  }
});
test("download names are safe and distinct per check-up; patient/record data isn't mutated", () => {
  const before = structuredClone({ patient, record });
  const first = createMedicalCertificateData(patient, record);
  const second = createMedicalCertificateData(patient, { ...record, id: "second-record" });
  assert.notEqual(first.filename, second.filename);
  const unusual = createMedicalCertificateData(
    { ...patient, patientId: "../../<>:ID" },
    { ...record, id: "../record" },
  );
  assert.doesNotMatch(unusual.filename, /[\\/:<>]/);
  assert.deepEqual({ patient, record }, before);
});

const assets = Promise.all([
  readFile(new URL("../public/templates/asian-college-medical-certificate.png", import.meta.url)),
  readFile(new URL("../public/fonts/Vera.ttf", import.meta.url)),
]).then(([template, font]) => ({ template, font }));

test("PDF builds as one A4 page with supplied template, embedded accented-name font and draft metadata", async () => {
  const bytes = await buildMedicalCertificatePdf(
    createMedicalCertificateData(patient, record),
    await assets,
  );
  const pdf = await PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 1);
  assert.equal(pdf.getPage(0).getWidth(), 595.28);
  assert.equal(pdf.getPage(0).getHeight(), 841.89);
  assert.match(pdf.getTitle(), /Draft/);
  assert.match(pdf.getSubject(), /not a valid medical certificate/);
  assert.ok(bytes.byteLength > 10000);
});
test("unsupported names fail visibly instead of silently downloading corrupted identity text", async () => {
  const data = createMedicalCertificateData({ ...patient, name: "Sample 🧪" }, record);
  await assert.rejects(buildMedicalCertificatePdf(data, await assets), /font cannot display/);
});

test("updated form accommodates long names and school emails within their separate fields", async () => {
  const data = createMedicalCertificateData(
    {
      ...patient,
      name: "María Concepción Peña de los Santos García Mendoza (Fictional Layout Test Only)",
      email: "maria.concepcion.sample.only.student@asiancollege.edu.ph",
    },
    record,
  );
  const bytes = await buildMedicalCertificatePdf(data, await assets);
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
  await assert.rejects(
    buildMedicalCertificatePdf(
      { ...data, email: "a".repeat(200) + "@example.invalid" },
      await assets,
    ),
    /too long/,
  );
});
