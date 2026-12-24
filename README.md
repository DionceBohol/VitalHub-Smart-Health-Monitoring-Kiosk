<p align="center">
  <img src="VitalHub-README/readme-assets/vitalhub.svg" width="88" alt="VitalHub pulse logo">
</p>

<h1 align="center">VitalHub</h1>
<p align="center"><strong>Smart Health Monitoring Kiosk</strong></p>

<p align="center">A campus check-up station where patients scan a QR code, choose what to measure and review their readings. Clinic staff use the web portal to register patients and manage records.</p>

<p align="center">
  <img src="VitalHub-README/readme-assets/stack.svg" alt="React 18, TypeScript, Vite 6, Tailwind CSS 4, Supabase and ESP32">
</p>

## A check-up in four steps

| 01 · Scan a patient QR code | 02 · Choose a measurement |
| :--- | :--- |
| ![Kiosk waiting for a QR scan](VitalHub-README/readme-assets/scan.png) | ![Five measurement options](VitalHub-README/readme-assets/selection.png) |
| **03 · Follow the live sensor prompts** | **04 · Review and submit readings** |
| ![Heart rate and oxygen countdown](VitalHub-README/readme-assets/pulse.png) | ![Completed measurements with retake options](VitalHub-README/readme-assets/review.png) |

*The screenshots show sample readings. The blood pressure cuff is experimental.*

## System features

- **Patient check-in.** Staff register a patient and generate a QR code. Patients confirm their identity on the kiosk before starting.
- **Flexible measurements.** Patients can take readings in any order, skip a measurement or repeat it before saving.
- **Live feedback.** The interface shows when the sensor detects a finger and counts down to the heart rate and oxygen results.
- **Visit history.** Patients can review past readings and open a temporary snapshot on their phone.

## Hardware

| Component | Role |
| --- | --- |
| USB QR scanner | Reads the patient code at check-in |
| Raspberry Pi and ESP32 | Connect the kiosk software to the sensors |
| GY-906 | Measures forehead temperature |
| MAX30102 | Captures heart rate and blood oxygen saturation |
| VL53L1X | Measures distance to calculate height |
| Four load cells and HX711 | Measure weight on the platform |
| Separate ESP32 and cuff | Run the experimental blood pressure measurement |

## Installation and local development

1. Install Node.js 24 and run `npm ci` from the folder containing `package.json`.
2. Copy `.env.example` to `.env.local`. Use a separate Supabase project with fictional data for demos. Configure the sensor addresses for your devices.
3. Run `npm run dev`. See [staff setup](supabase/ADMIN_SETUP.md) for admin access.
4. Run `npm test` for automated checks and `npm run build` to verify the browser build.

## Privacy and deployment

The supplied SQL includes anonymous kiosk access to patient and measurement tables. The admin migration leaves anonymous reads in place. Do not connect a public demo to real records. Restrict access to the intended patient and enforce authorization on the server before handling real data. Browser configuration is visible to visitors. Never use a privileged key in a VITE_ variable.

Patient QR codes contain readable personal details. Keep real QR images, medical certificates, exports and browser data out of version control.

See [sensor setup](sensor-server/README.md) and [blood pressure setup](bp-server/README.md). For the Python service on another device, set VITALHUB_UI_ORIGINS to the exact browser origins. The default allows loopback only.

## Reviewing VitalHub

Start at `src/app/routes.ts` to trace a page to its screen. Paths below are relative to `src/app/`.

| What to check | Where to look |
| --- | --- |
| Staff sign-in and access | `screens/AdminLogin.tsx`, `components/AdminGuard.tsx`, `lib/adminIdentity.ts` |
| Registration and profile edits | `screens/PatientRegistration.tsx`, `components/PatientEditForm.tsx`, `lib/patientRoles.ts` |
| Patient QR lookup | `screens/UserVerification.tsx`, `lib/patientQr.ts` |
| Live sensor data | `lib/sensorService.ts` for general readings and `lib/bpConnection.ts` for blood pressure |
| Measurement selection and saving | `screens/MeasurementSelection.tsx`, `lib/checkupFlow.ts`, `lib/measurementRecords.ts` |
| Overview and comments | `screens/ResultsSummary.tsx`, `lib/healthComments.ts`, `lib/readingRange.ts` |

### Local checks

Use Node.js 24 and run `npm test` from the project root. The tests use simulated sensor input. Run `npm run build` to check the production bundle.

For a manual check, use a test database and fictional patient details. Verify that the staff name appears after login, the role options match on both forms, and the saved patient can be found by QR. Check that only completed readings appear in the overview. The BP persistence tests in `tests/bpPersistence.test.mjs` cover saving prototype readings and excluding them from clinical certificate data.

## Phone history QR on the results overview

Restart `npm run dev` after installing this update. The QR appears at the top
of the right-hand comments card after submission. It shares a read-only snapshot
of the patient's 20 most recent completed check-ups, loaded through the kiosk's
existing Supabase access. No database migration is required.

Connect the phone to the same Wi-Fi as the computer running Vite. The server
binds to `0.0.0.0`; allow its port through the host firewall on the trusted local
network. Network client isolation can prevent phones from reaching the host.
The QR uses the page's network origin. When the kiosk is opened at localhost,
the app discovers private IPv4 addresses; staff must choose if there are several.
Use the **web server computer's IP**, which may differ from the sensor Pi.
Optionally configure `VITE_PATIENT_HISTORY_ORIGIN` in `.env.local` and restart.
Changing Wi-Fi/IP requires generating a new QR. Supabase access is needed when
the kiosk prepares the snapshot; reading that snapshot on the phone is local.

Links expire 15 minutes after creation and continue working after Finish.
The snapshot does not update when more measurements are saved. Return to the
overview to generate a new copy. Anyone with the QR/link can read that copy until
expiry: it is a temporary access link, not a patient account or permanent login.
The server uses 32 random bytes for the token, keeps it in the URL fragment and
Authorization header, sends no-store responses, and shares no name, student ID,
email, or date of birth. Snapshots live only in server memory, are removed on
expiry/request cleanup, and disappear when the web server restarts. Expiry
cannot erase screenshots or copies already made by a recipient.

The local API is provided by `server/historySharePlugin.mjs` for both Vite dev
and `npx vite preview --host 0.0.0.0` after `npm run build`. Deploying `dist`
alone to a static server does not provide this API; the UI reports that sharing
is unavailable. A hosted deployment needs a backend for the sharing endpoint.

Security boundary: this feature restricts each phone-history token to its
snapshot; it does not introduce authentication across the existing kiosk/admin
app. The supplied Supabase SQL currently allows anonymous measurement reads
and writes. Before exposing the app publicly, implement patient/staff
authentication and appropriate RLS, plus HTTPS. Local HTTP does not encrypt
the QR token or readings in transit; use only the intended trusted network.

## Patient ID column migration

For patient roles, run `supabase/add_patient_role.sql` before using the updated
registration form. New patients select Student, Faculty or Staff; existing
profiles can be updated in Patient Records. Old profiles/check-ups remain NULL
until a role is known. New measurements record the role from the verified patient
session, so profile edits do not rewrite historical check-ups. Rescan a patient
after editing their role. These roles do not grant admin access.

The app now uses `patient_id` in both `public.patients` and
`public.health_measurements`, and `patientId` in application data. For an existing
database, run `supabase/rename_student_id_to_patient_id.sql` in Supabase SQL Editor
before using this version. Finish active check-ups first, apply the SQL, then
refresh all kiosk/admin browser tabs together. Old app builds still query the
old column and must also be updated. Existing ID values and foreign-key links
are preserved. The migration can be rerun after success.

Previously printed QR codes with `studentId` are still accepted. Browser patient
caches and scanned-patient sessions are converted on startup without changing
their IDs or storage keys. New QR codes use `patientId`. The patient name remains
the existing `name` column; there was no `student_name` field to rename.

