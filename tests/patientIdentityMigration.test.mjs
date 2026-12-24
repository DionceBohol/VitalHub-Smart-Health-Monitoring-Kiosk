import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizePatientIdentityFields,
  migratePatientIdentityStorage,
} from "../src/app/lib/patientIdentityMigration.ts";
import { readFileSync } from "node:fs";
import { transformSync } from "esbuild";

test("printed legacy QR codes and new QR codes resolve the same patient", () => {
  const code = transformSync(
    readFileSync(new URL("../src/app/lib/patientQr.ts", import.meta.url), "utf8"),
    { loader: "ts", format: "cjs" },
  ).code;
  const module = { exports: {} };
  new Function("require", "module", "exports", code)(
    (name) => {
      if (name === "./patientIdentityMigration") return { normalizePatientIdentityFields };
      // Database imports are irrelevant to pure QR encoding and decoding.
      return {};
    },
    module,
    module.exports,
  );
  const { createPatientQrPayload, parsePatientQrPayload } = module.exports;
  const old = {
    version: 1,
    type: "vitalhub.patient",
    studentId: "KEEP-ID",
    name: "Example",
    email: "example@example.invalid",
    dob: "2000-01-01",
  };
  const expected = normalizePatientIdentityFields(old);
  assert.deepEqual(parsePatientQrPayload(JSON.stringify(old)), expected);
  assert.deepEqual(parsePatientQrPayload(createPatientQrPayload(old)), expected);
  assert.deepEqual(parsePatientQrPayload(createPatientQrPayload(expected)), expected);
  assert.equal(parsePatientQrPayload("null"), null);
});

test("old identity converts without replacing a current patient ID", () => {
  const old = { studentId: "OLD", name: "Patient" };
  assert.deepEqual(normalizePatientIdentityFields(old), { patientId: "OLD", name: "Patient" });
  assert.equal(old.studentId, "OLD");
  assert.deepEqual(normalizePatientIdentityFields({ ...old, patientId: "NEW" }), {
    patientId: "NEW",
    name: "Patient",
  });
  assert.equal(normalizePatientIdentityFields(null), null);
});
test("migration preserves IDs, cache keys and unrelated data and is repeatable", () => {
  const data = new Map([
    ["scannedPatient", JSON.stringify({ studentId: "OLD", name: "Patient" })],
    ["vitalhub.patient.OLD", JSON.stringify({ studentId: "OLD", qrId: "KEEP" })],
    ["vitalhub.patient.bad", "{broken"],
    ["unrelated", JSON.stringify({ studentId: "UNCHANGED" })],
  ]);
  const store = {
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i],
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
  };
  migratePatientIdentityStorage(store);
  const snapshot = [...data];
  migratePatientIdentityStorage(store);
  assert.deepEqual([...data], snapshot);
  assert.equal(JSON.parse(data.get("scannedPatient")).patientId, "OLD");
  assert.deepEqual(JSON.parse(data.get("vitalhub.patient.OLD")), {
    patientId: "OLD",
    qrId: "KEEP",
  });
  assert.equal(JSON.parse(data.get("unrelated")).studentId, "UNCHANGED");
  assert.equal(data.get("vitalhub.patient.bad"), "{broken");
});
