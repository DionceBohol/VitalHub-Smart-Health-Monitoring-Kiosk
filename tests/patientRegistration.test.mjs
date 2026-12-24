import { test } from "node:test";
import assert from "node:assert/strict";
import { duplicatePatientFields, registerPatient } from "../src/app/lib/patientRegistration.ts";

const patient = {
  role: "student",
  version: 1,
  type: "vitalhub.patient",
  patientId: "2026-12345",
  name: "Maria Santos Cruz",
  email: "mcruz.student@asiancollege.edu.ph",
  dob: "2000-01-01",
  department: "BS Accountancy",
  registeredAt: "2026-10-09",
  qrId: "QR-TEST",
};
const different = {
  ...patient,
  patientId: "2026-98765",
  name: "Other Patient",
  email: "other.student@asiancollege.edu.ph",
};
test("registration requires one of the three patient roles", async () => {
  for (const role of [undefined, "", "admin", "Faculty"]) {
    await assert.rejects(registerPatient(null, storage(), { ...patient, role }), /Select a role/);
  }
  for (const role of ["student", "faculty", "staff"]) {
    const cache = storage();
    await registerPatient(null, cache, { ...patient, role });
    assert.equal(JSON.parse(cache.getItem(`vitalhub.patient.${patient.patientId}`)).role, role);
  }
});
function storage(initial = []) {
  const entries = new Map(
    initial.map((p) => [`vitalhub.patient.${p.patientId}`, JSON.stringify(p)]),
  );
  return {
    get length() {
      return entries.size;
    },
    key: (i) => [...entries.keys()][i],
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
}
function mock(pages = [[]], insertError = null, readError = null) {
  const calls = [];
  const client = {};
  for (const method of ["from", "select", "order"])
    client[method] = (...args) => {
      calls.push([method, ...args]);
      return client;
    };
  client.range = async (start, end) => {
    calls.push(["range", start, end]);
    return { data: pages[start / 200] ?? [], error: readError };
  };
  client.insert = async (row) => {
    calls.push(["insert", row]);
    return { error: insertError };
  };
  return { client, calls };
}
const row = (p) => ({ patient_id: p.patientId, name: p.name, email: p.email });

test("any one matching field blocks registration, ignoring case and repeated whitespace", async () => {
  for (const [field, label] of [
    ["patientId", "Patient ID"],
    ["name", "full name"],
    ["email", "email address"],
  ]) {
    const existing = {
      ...different,
      [field]: `  ${patient[field].toUpperCase().replaceAll(" ", "   ")}  `,
    };
    assert.deepEqual(duplicatePatientFields(patient, existing), [label]);
    const { client, calls } = mock([[row(existing)]]);
    const cache = storage();
    await assert.rejects(registerPatient(client, cache, patient), /already exists/);
    assert.equal(
      calls.some((call) => call[0] === "insert"),
      false,
    );
    assert.equal(cache.length, 0);
  }
});
test("matching all three fields is rejected and the original record stays unchanged", async () => {
  const cache = storage([patient]);
  await assert.rejects(
    registerPatient(null, cache, { ...patient, dob: "2001-01-01" }),
    /already exists/,
  );
  assert.deepEqual(JSON.parse(cache.getItem(`vitalhub.patient.${patient.patientId}`)), patient);
});
test("a unique registration inserts (never upserts) and caches only after success", async () => {
  const cache = storage();
  const { client, calls } = mock([[row(different)]]);
  assert.deepEqual(await registerPatient(client, cache, patient), { cacheWarning: false });
  const inserts = calls.filter((call) => call[0] === "insert");
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0][1].patient_id, patient.patientId);
  assert.equal(inserts[0][1].role, "student");
  assert.equal(cache.length, 1);
});
test("literal partial matches and email underscores are not duplicates", async () => {
  const proposed = { ...patient, name: "Maria Cruz", email: "m_cruz@example.invalid" };
  const existing = { ...different, name: "Maria Cruz Jr", email: "mxcruz@example.invalid" };
  assert.deepEqual(duplicatePatientFields(proposed, existing), []);
  await registerPatient(mock([[row(existing)]]).client, storage(), proposed);
});
test("duplicate checks include later pages of shared patients", async () => {
  const pages = [
    Array.from({ length: 200 }, (_, i) => row({ ...different, patientId: String(i) })),
    [row(patient)],
  ];
  const { client, calls } = mock(pages);
  await assert.rejects(registerPatient(client, storage(), patient), /already exists/);
  assert.deepEqual(
    calls.filter((c) => c[0] === "range"),
    [
      ["range", 0, 199],
      ["range", 200, 399],
    ],
  );
  assert.equal(
    calls.some((c) => c[0] === "insert"),
    false,
  );
});
test("database lookup failures block saving, without using an empty local list as fallback", async () => {
  const { client, calls } = mock([[]], null, { message: "Offline" });
  const cache = storage();
  await assert.rejects(registerPatient(client, cache, patient), /Unable to check/);
  assert.equal(cache.length, 0);
  assert.equal(
    calls.some((c) => c[0] === "insert"),
    false,
  );
});
test("database unique conflicts and insert failures never create local ghost patients", async () => {
  for (const error of [{ code: "23505" }, { code: "42501" }]) {
    const cache = storage();
    await assert.rejects(
      registerPatient(mock([[]], error).client, cache, patient),
      error.code === "23505" ? /already exists/ : /Unable to register/,
    );
    assert.equal(cache.length, 0);
  }
});
test("local-only checks block matching names or emails across different IDs", async () => {
  for (const field of ["name", "email"]) {
    const cache = storage([{ ...different, [field]: patient[field] }]);
    await assert.rejects(registerPatient(null, cache, patient), /already exists/);
    assert.equal(cache.length, 1);
  }
  const cache = storage([different]);
  await registerPatient(null, cache, patient);
  assert.equal(cache.length, 2);
});
test("cache failure after shared insert is a warning, not a false registration failure", async () => {
  const cache = storage();
  cache.setItem = () => {
    throw new Error("Storage full");
  };
  assert.deepEqual(await registerPatient(mock().client, cache, patient), { cacheWarning: true });
});
test("missing department is rejected before any database operation", async () => {
  const { client, calls } = mock();
  await assert.rejects(
    registerPatient(client, storage(), { ...patient, department: " " }),
    /required/,
  );
  assert.equal(calls.length, 0);
});
