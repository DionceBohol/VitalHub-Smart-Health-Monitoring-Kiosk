// Manual visual QA: node tests/previewMedicalCertificate.mjs
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createMedicalCertificateData } from "../src/app/lib/medicalCertificateData.ts";
import { buildMedicalCertificatePdf } from "../src/app/lib/medicalCertificatePdf.ts";
import {
  certificatePatient as patient,
  certificateRecord as record,
} from "./fixtures/medicalCertificate.mjs";

const [template, font] = await Promise.all([
  readFile(new URL("../public/templates/asian-college-medical-certificate.png", import.meta.url)),
  readFile(new URL("../public/fonts/Vera.ttf", import.meta.url)),
]);
const folder = new URL("../tmp/pdfs/", import.meta.url);
await mkdir(folder, { recursive: true });
const examples = [
  ["certificate-sample", patient, record],
  [
    "certificate-missing",
    { ...patient, email: "", gender: "", dob: "" },
    {
      ...record,
      completed_at: null,
      temperature: null,
      systolic: null,
      diastolic: null,
      heart_rate: null,
      spo2: null,
      height: null,
      weight: null,
    },
  ],
  [
    "certificate-long",
    {
      ...patient,
      name: "María Concepción Peña de los Santos García Mendoza (Fictional Layout Test Only)",
      email: "maria.concepcion.sample.only.student@asiancollege.edu.ph",
      patientId: "2099-12345678901234567890",
    },
    { ...record, systolic: 123, diastolic: null },
  ],
];
for (const [name, samplePatient, sampleRecord] of examples) {
  const data = createMedicalCertificateData(samplePatient, sampleRecord);
  const output = new URL(`${name}.pdf`, folder);
  await writeFile(output, await buildMedicalCertificatePdf(data, { template, font }));
  console.log(output.pathname);
}
