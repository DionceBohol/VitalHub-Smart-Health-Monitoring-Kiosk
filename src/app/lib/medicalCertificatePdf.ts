import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { MedicalCertificateData } from "./medicalCertificateData";

export type CertificateAssets = { template: Uint8Array; font: Uint8Array };

/** Fill the supplied clinic form locally; no patient data is sent to a PDF service. */
export async function buildMedicalCertificatePdf(
  data: MedicalCertificateData,
  assets: CertificateAssets,
) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(assets.font, { subset: true });
  const template = await pdf.embedPng(assets.template);
  const page = pdf.addPage([595.28, 841.89]); // A4 portrait.
  const sx = page.getWidth() / 1055;
  const sy = page.getHeight() / 1491;
  const ink = rgb(0.08, 0.14, 0.23);
  const warning = rgb(0.55, 0.17, 0.04);
  const glyphs = new Set(font.getCharacterSet());
  page.drawImage(template, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });

  // Coordinates refer to the original 1055 x 1491 template. Baselines sit above
  // its ruled lines. Shrink long values to fit rather than silently truncating.
  const text = (
    value: string,
    x: number,
    baseline: number,
    width: number,
    size = 20,
    color = ink,
    centered = false,
  ) => {
    for (const character of value) {
      if (!glyphs.has(character.codePointAt(0)!)) {
        throw new Error(
          "A patient field contains a character the PDF font cannot display. The PDF was not downloaded; ask the administrator to add a compatible font.",
        );
      }
    }
    const availableWidth = width * sx;
    let fontSize = size * sy;
    const originalWidth = font.widthOfTextAtSize(value, fontSize);
    if (originalWidth > availableWidth) fontSize *= availableWidth / originalWidth;
    if (fontSize < 6)
      throw new Error(
        "A patient field is too long to fit this certificate legibly. Review the patient information before downloading.",
      );
    const offset = centered ? (availableWidth - font.widthOfTextAtSize(value, fontSize)) / 2 : 0;
    page.drawText(value, {
      x: x * sx + offset,
      y: page.getHeight() - baseline * sy,
      size: fontSize,
      font,
      color,
    });
  };

  // The updated form splits the name line into Name and Email. Use two lines
  // for long identities instead of shrinking them below a readable 14px.
  const identity = (value: string, x: number, width: number) => {
    const fits = (part: string) => font.widthOfTextAtSize(part, 14 * sy) <= width * sx;
    if (fits(value)) return text(value, x, 387, width);
    let split = 1;
    while (split < value.length && fits(value.slice(0, split + 1))) split++;
    const wordBoundary = value.lastIndexOf(" ", split);
    if (wordBoundary > 0) split = wordBoundary;
    const emailBoundary = value.indexOf("@") + 1;
    if (emailBoundary > 0 && emailBoundary <= split && fits(value.slice(emailBoundary)))
      split = emailBoundary;
    const first = value.slice(0, split).trim();
    const second = value.slice(split).trim();
    if (!fits(second))
      throw new Error(
        "A patient name or email is too long for this form. Review the information before downloading.",
      );
    text(first, x, 370, width, 14);
    text(second, x, 387, width, 14);
  };

  // The original image's subtitle implies an issued certificate. Replace it:
  // saved kiosk data alone is not a clinical examination or medical sign-off.
  page.drawRectangle({
    x: 40 * sx,
    y: page.getHeight() - 295 * sy,
    width: 975 * sx,
    height: 42 * sy,
    color: rgb(1, 1, 1),
  });
  text(
    "DRAFT - FOR CLINICIAN REVIEW; NOT A VALID MEDICAL CERTIFICATE",
    48,
    271,
    959,
    20,
    warning,
    true,
  );
  text(
    "Saved kiosk readings are unverified, including any prototype values. Clinical review and sign-off required.",
    50,
    291,
    955,
    13,
    warning,
    true,
  );

  identity(data.name, 152, 409);
  identity(data.email, 668, 334);
  text(data.age, 152, 433, 155);
  text(data.gender, 409, 433, 156);
  text(data.patientId, 735, 433, 268);
  text("Age calculated at the check-up date using the recorded date of birth.", 75, 460, 926, 13);

  text(data.bloodPressure, 244, 550, 232, 19);
  text(data.heartRate, 244, 587, 170);
  text(data.spo2, 244, 624, 170);
  text(data.temperature, 719, 550, 164);
  text(data.height, 719, 587, 164);
  text(data.weight, 719, 623, 164);
  text(data.bmi, 719, 658, 164);
  text(
    "BMI calculated from this check-up's height and weight; no diagnosis or fitness assessment is generated.",
    75,
    686,
    926,
    12,
  );

  text(data.date, 269, 769, 225, 19);
  text(data.time, 780, 769, 215, 18);
  text(`Saved check-up: ${data.status}. Time zone: Asia/Manila (UTC+08:00).`, 75, 801, 926, 13);

  // Assessment, all fitness checkboxes, remarks, clinician identity, signature,
  // and date signed remain blank for an authorized clinician to complete.
  text("For clinician completion", 600, 849, 399, 14, warning);
  text("For clinician completion", 600, 1052, 399, 14, warning);
  text("Signature required", 775, 1252, 224, 14, warning);
  text(`VitalHub draft | Check-up ID: ${data.recordId}`, 40, 1474, 975, 12);

  pdf.setTitle("Asian College - Draft medical certificate for clinician review");
  pdf.setAuthor("VitalHub");
  pdf.setSubject(
    "Unverified saved kiosk measurements; not a valid medical certificate. No automated clinical assessment.",
  );
  pdf.setCreator("VitalHub patient records");
  return pdf.save();
}
