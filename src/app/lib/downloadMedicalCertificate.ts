import { createMedicalCertificateData } from "./medicalCertificateData";
import { buildMedicalCertificatePdf, type CertificateAssets } from "./medicalCertificatePdf";
import type { StoredPatient } from "./patientQr";
import type { PatientMeasurement } from "./patientMeasurementHistory";

let assetPromise: Promise<CertificateAssets> | undefined;

function loadAssets() {
  if (!assetPromise) {
    const readAsset = async (path: string) => {
      const response = await fetch(`${import.meta.env.BASE_URL}${path}`);
      if (!response.ok)
        throw new Error(
          "The certificate template or font could not be loaded. Check the connection to the app and try again.",
        );
      return new Uint8Array(await response.arrayBuffer());
    };
    assetPromise = Promise.all([
      readAsset("templates/asian-college-medical-certificate.png?v=2-email"),
      readAsset("fonts/Vera.ttf"),
    ])
      .then(([template, font]) => ({ template, font }))
      .catch((error) => {
        assetPromise = undefined; // A failed request must not prevent a later retry.
        throw error;
      });
  }
  return assetPromise;
}

export async function downloadMedicalCertificate(
  patient: StoredPatient,
  record: PatientMeasurement,
) {
  const data = createMedicalCertificateData(patient, record);
  const bytes = await buildMedicalCertificatePdf(data, await loadAssets());
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = data.filename;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Allow the browser to consume the download before releasing the Blob.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
