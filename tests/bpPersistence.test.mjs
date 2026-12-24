import * as roles from "../src/app/lib/patientRoles.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";
import * as bp from "../src/app/lib/storedBloodPressure.ts";
import { createMedicalCertificateData } from "../src/app/lib/medicalCertificateData.ts";
import { certificatePatient, certificateRecord } from "./fixtures/medicalCertificate.mjs";

const code = transformSync(
  readFileSync(new URL("../src/app/lib/measurementRecords.ts", import.meta.url), "utf8"),
  { loader: "ts", format: "cjs" },
).code;
const prototype = bp.storedBloodPressure({ systolic: 98.1, diastolic: 77.9, algorithmValid: true });
function setup(configured = true) {
  const rows = new Map(),
    calls = [];
  const state = new Map([
    ["scannedPatient", JSON.stringify({ patientId: "TEST-PATIENT", role: "staff" })],
  ]);
  const store = {
    getItem: (key) => state.get(key) ?? null,
    setItem: (key, value) => state.set(key, value),
  };
  const controls = { error: null, dropSpo2: false, readError: null, roundBp: false };
  const client = {
    from(table) {
      assert.equal(table, "health_measurements");
      return {
        async upsert(row, options) {
          calls.push(row);
          assert.equal(options.onConflict, "id");
          if (!controls.error)
            rows.set(row.id, {
              ...rows.get(row.id),
              ...row,
              ...(controls.dropSpo2 ? { spo2: null } : {}),
              ...(controls.roundBp
                ? { systolic: Math.round(row.systolic), diastolic: Math.round(row.diastolic) }
                : {}),
            });
          return { error: controls.error };
        },
        select(columns) {
          assert.equal(columns, "id, heart_rate, spo2, systolic, diastolic");
          return {
            eq(field, id) {
              assert.equal(field, "id");
              return {
                async single() {
                  return { data: rows.get(id) ?? null, error: controls.readError };
                },
              };
            },
          };
        },
      };
    },
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", "sessionStorage", code)(
    (name) => {
      if (name === "./supabase") return { supabase: configured ? client : null };
      if (name === "./patientRoles.ts") return roles;
      if (name === "./storedBloodPressure") return bp;
      throw new Error("Unexpected dependency " + name);
    },
    module,
    module.exports,
    store,
  );
  return { ...module.exports, rows, calls, store, controls };
}
test("BP-only submission stores exact decimal SYS/DIA and provenance on the patient check-up", async () => {
  const f = setup();
  assert.equal(f.hasRecordedMeasurements({ bpPrototype: prototype }), true);
  await f.saveMeasurementProgress({ bpPrototype: prototype }, true);
  const [row] = f.rows.values();
  assert.equal(row.patient_id, "TEST-PATIENT");
  assert.equal(row.role, "staff");
  assert.deepEqual(row.bp_prototype, prototype);
  assert.ok(row.completed_at);
  assert.equal(row.systolic, 98.1);
  assert.equal(row.diastolic, 77.9);
  assert.equal(row.heart_rate, null);
  assert.equal(row.bp_prototype.map, undefined);
  assert.equal(f.readMeasurementProgress().bpPrototype.systolic, 98.1);
});
test("later sensor saves and repeated submit retain BP on one row without duplicating it", async () => {
  const f = setup();
  await f.saveMeasurementProgress({ temperature: 36.5 });
  await f.saveMeasurementProgress({ bpPrototype: prototype }, true);
  await f.saveMeasurementProgress({}, true);
  assert.equal(f.rows.size, 1);
  const [row] = f.rows.values();
  assert.equal(row.temperature, 36.5);
  assert.deepEqual(row.bp_prototype, prototype);
  assert.equal(row.systolic, 98.1);
  assert.equal(row.diastolic, 77.9);
});
test("failed DB save is retryable and never claims a successful local BP save", async () => {
  const f = setup();
  f.controls.error = { message: "bp_prototype column missing" };
  await assert.rejects(
    f.saveMeasurementProgress({ bpPrototype: prototype }, true),
    /add_bp_prototype.sql/,
  );
  assert.equal(f.readMeasurementProgress().bpPrototype, undefined);
  f.controls.error = null;
  await f.saveMeasurementProgress({ bpPrototype: prototype }, true);
  assert.equal(f.rows.size, 1);
});
test("no database, missing patient, invalid or incomplete BP cannot be submitted", async () => {
  await assert.rejects(
    setup(false).saveMeasurementProgress({ bpPrototype: prototype }),
    /not configured/,
  );
  const f = setup();
  f.store.setItem("scannedPatient", "null");
  await assert.rejects(f.saveMeasurementProgress({ bpPrototype: prototype }), /Patient session/);
  for (const value of [
    null,
    { systolic: 120, diastolic: null },
    { systolic: 120, diastolic: 80, algorithmValid: false },
  ])
    assert.throws(() => bp.storedBloodPressure(value), /No complete BP/);
  await assert.rejects(
    setup().saveMeasurementProgress({ bpPrototype: { ...prototype, clinicalValidated: true } }),
    /invalid BP/,
  );
});
test("prototype BP appears in history without becoming clinical certificate data", () => {
  const row = { ...certificateRecord, systolic: 98.1, diastolic: 77.9, bp_prototype: prototype };
  assert.equal(bp.historyBloodPressure(row), "98.1/77.9 mmHg · Prototype");
  assert.equal(createMedicalCertificateData(certificatePatient, row).bloodPressure, "Not recorded");
  assert.equal(bp.historyBloodPressure(certificateRecord), "119/78 mmHg");
});

test("optical BPM and SpO2 persist together through later measurements and final submission", async () => {
  const f = setup();
  await f.saveMeasurementProgress({ heartRate: 83, spo2: 100 });
  await f.saveMeasurementProgress({ weight: 49 });
  await f.saveMeasurementProgress({}, true);
  assert.equal(f.rows.size, 1);
  const [row] = f.rows.values();
  assert.equal(row.heart_rate, 83);
  assert.equal(row.spo2, 100);
  assert.equal(row.weight, 49);
  assert.ok(row.completed_at);
  assert.equal(f.readMeasurementProgress().spo2, 100);
});

test("missing SpO2 column shows the migration and preserves a retry without claiming saved results", async () => {
  const f = setup();
  f.controls.error = {
    code: "PGRST204",
    message: "Could not find the 'spo2' column of 'health_measurements' in the schema cache",
  };
  await assert.rejects(f.saveMeasurementProgress({ heartRate: 83, spo2: 100 }), /add_spo2.sql/);
  assert.equal(f.readMeasurementProgress().spo2, undefined);
  assert.equal(f.rows.size, 0);
  f.controls.error = null;
  await f.saveMeasurementProgress({ heartRate: 83, spo2: 100 });
  assert.equal([...f.rows.values()][0].spo2, 100);
  await assert.rejects(
    setup(false).saveMeasurementProgress({ heartRate: 83, spo2: 100 }),
    /database connection is not configured/,
  );
});

test("successful write with an empty stored SpO2 cannot be marked as recorded", async () => {
  const f = setup();
  f.controls.dropSpo2 = true;
  await assert.rejects(f.saveMeasurementProgress({ heartRate: 83, spo2: 100 }), /did not retain/);
  assert.equal(f.readMeasurementProgress().spo2, undefined);
  f.controls.dropSpo2 = false;
  await f.saveMeasurementProgress({ heartRate: 83, spo2: 100 });
  assert.equal(f.rows.size, 1);
  assert.equal(f.readMeasurementProgress().spo2, 100);
});

test("read-back failure does not claim a verified optical save and retry uses the same row", async () => {
  const f = setup();
  f.controls.readError = { message: "Read unavailable" };
  await assert.rejects(
    f.saveMeasurementProgress({ heartRate: 83, spo2: 100 }),
    /Unable to confirm saved/,
  );
  assert.equal(f.readMeasurementProgress().spo2, undefined);
  f.controls.readError = null;
  await f.saveMeasurementProgress({ heartRate: 83, spo2: 100 });
  assert.equal(f.rows.size, 1);
});

test("integer-only schema errors and silent rounding require the BP column migration", async () => {
  const f = setup();
  f.controls.error = { code: "22P02", message: 'invalid input syntax for type integer: "98.1"' };
  await assert.rejects(
    f.saveMeasurementProgress({ bpPrototype: prototype }, true),
    /use_existing_bp_columns.sql/,
  );
  f.controls.error = null;
  f.controls.roundBp = true;
  await assert.rejects(
    f.saveMeasurementProgress({ bpPrototype: prototype }, true),
    /use_existing_bp_columns.sql/,
  );
  assert.equal(f.readMeasurementProgress().bpPrototype, undefined);
  f.controls.roundBp = false;
  await f.saveMeasurementProgress({ bpPrototype: prototype }, true);
  assert.equal(f.rows.size, 1);
  assert.equal([...f.rows.values()][0].systolic, 98.1);
});
