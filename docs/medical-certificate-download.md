# Certificate draft downloads

Open **Patient Records**, select a patient's name, and choose **Download PDF** beside a saved check-up in Measurement history. Each download uses the supplied Asian College form, the current saved patient details, and only that check-up's saved readings. No external PDF service receives patient data.

- Age is completed years on the check-up's recorded `created_at` date in Asia/Manila, calculated from date of birth. Invalid or missing birthdates produce **Unavailable**.
- Date/time use that same saved timestamp in Philippine time, not the download time. This is the timestamp currently shown in history, not a clinician-confirmed examination time.
- BMI is calculated from that row's height (cm) and weight (kg), rounded to one decimal. No BMI classification is generated.
- Missing values say **Not recorded**. In-progress rows say **In progress - incomplete**. Raw saved readings are not replaced or adjusted; live cuff pressure is never substituted for systolic/diastolic BP.
- Downloads are explicitly **drafts, not valid medical certificates**. Diagnosis, fitness checkboxes, remarks, clinician name/signature and date signed remain blank. Saved completion status does not mean clinically validated readings.
- The updated form has fields for name, email, age, sex (using the recorded gender), and school ID. Contact number and department are not printed because this template has no fields for them. Long names/emails can use two lines within their fields.

The provided template is `public/templates/asian-college-medical-certificate.png`. Overlay coordinates are in `src/app/lib/medicalCertificatePdf.ts`; changing the template layout requires realigning the fields. The bundled Bitstream Vera font supports accented Latin names (including ñ); its redistribution license is in `public/fonts/bitstream-vera-license.txt`. Unsupported glyphs or excessively long fields cause a visible error rather than a corrupted/truncated identity.

Verification:

```text
node --test --test-isolation=none tests/medicalCertificate.test.mjs
node tests/previewMedicalCertificate.mjs
npm run build
```

Preview PDFs use fictional fixtures only and are written to `tmp/pdfs/`. Render them with `pdftoppm` before inspecting layout changes. No test writes to the patient database.
