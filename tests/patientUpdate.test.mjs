import { test } from "node:test";
import assert from "node:assert/strict";
import { updatePatient } from "../src/app/lib/patientUpdate.ts";
import { lookupPatient } from "../src/app/lib/patientLookup.ts";

const original = {
  version: 1,
  type: "vitalhub.patient",
  patientId: "2023-555855",
  name: "Old Name",
  email: "old@example.invalid",
  dob: "2000-01-01",
  qrId: "QR-UNCHANGED",
  registeredAt: "2026-01-01",
  department: "BS Accountancy",
};
const edits = {
  role: "faculty",
  name: " Updated Name ",
  email: "new@example.invalid",
  dob: "2001-02-03",
  contact: "0912 345 6789",
  gender: "female",
  department: "BS Computer Science",
};
const row = {
  role: edits.role,
  patient_id: original.patientId,
  name: edits.name.trim(),
  email: edits.email,
  dob: edits.dob,
  contact: edits.contact,
  gender: edits.gender,
  department: edits.department,
  qr_id: original.qrId,
  registered_at: original.registeredAt,
};
function storage() {
  const entries = new Map([[`vitalhub.patient.${original.patientId}`, JSON.stringify(original)]]);
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
  };
}
function mock(response) {
  const calls = [];
  const client = {};
  for (const method of ["from", "update", "eq", "select", "abortSignal"])
    client[method] = (...args) => {
      calls.push([method, ...args]);
      return client;
    };
  client.single = client.maybeSingle = async () => response;
  return { client, calls };
}

test("editing updates only the selected profile, preserving Patient ID, QR ID and history linkage", async () => {
  const { client, calls } = mock({ data: row, error: null });
  const cache = storage();
  const result = await updatePatient(client, cache, original, {
    ...edits,
    patientId: "OTHER",
    qrId: "OTHER",
  });
  assert.deepEqual(
    calls.find((c) => c[0] === "eq"),
    ["eq", "patient_id", original.patientId],
  );
  assert.deepEqual(calls.find((c) => c[0] === "update")[1], { ...edits, name: "Updated Name" });
  assert.deepEqual(
    calls.filter((c) => c[0] === "from"),
    [["from", "patients"]],
  );
  assert.equal(result.patient.patientId, original.patientId);
  assert.equal(result.patient.role, "faculty");
  assert.equal(result.patient.qrId, original.qrId);
  assert.equal(result.patient.registeredAt, original.registeredAt);
  assert.equal(
    JSON.parse(cache.getItem(`vitalhub.patient.${original.patientId}`)).name,
    "Updated Name",
  );
});
test("Department / Course and other required profile fields cannot be blank", async () => {
  for (const invalid of [{ department: "   " }, { name: " " }, { email: "invalid" }, { dob: "" }]) {
    const { client, calls } = mock({ data: row });
    await assert.rejects(
      updatePatient(client, storage(), original, { ...edits, ...invalid }),
      /required/,
    );
    assert.equal(calls.length, 0);
  }
});
test("failed, denied, or zero-row updates leave the local record untouched", async () => {
  for (const response of [
    { error: { message: "Denied" }, data: null },
    { error: null, data: null },
  ]) {
    const cache = storage();
    await assert.rejects(
      updatePatient(mock(response).client, cache, original, edits),
      /Unable to save/,
    );
    assert.deepEqual(JSON.parse(cache.getItem(`vitalhub.patient.${original.patientId}`)), original);
  }
});
test("local-only edit works and storage failure is reported accurately", async () => {
  const cache = storage();
  assert.equal((await updatePatient(null, cache, original, edits)).patient.name, "Updated Name");
  const blocked = {
    setItem() {
      throw new Error("Full");
    },
  };
  await assert.rejects(updatePatient(null, blocked, original, edits), /browser/);
  assert.equal(
    (await updatePatient(mock({ data: row }).client, blocked, original, edits)).cacheWarning,
    true,
  );
});
test("an existing QR's unchanged Patient ID resolves to current details after editing", async () => {
  const cache = storage();
  const { client, calls } = mock({ data: row, error: null });
  const current = await lookupPatient(client, cache, original.patientId);
  assert.equal(current.name, "Updated Name");
  assert.equal(current.role, "faculty");
  assert.equal(current.email, edits.email);
  assert.equal(current.dob, edits.dob);
  assert.equal(current.qrId, original.qrId);
  assert.deepEqual(
    calls.find((c) => c[0] === "eq"),
    ["eq", "patient_id", original.patientId],
  );
  assert.equal((await lookupPatient(null, cache, original.patientId)).name, "Updated Name");
});
test("shared lookup never falls back to stale records on deletion or connection failure", async () => {
  assert.equal(
    await lookupPatient(mock({ data: null, error: null }).client, storage(), original.patientId),
    null,
  );
  await assert.rejects(
    lookupPatient(
      mock({ data: null, error: { message: "Offline" } }).client,
      storage(),
      original.patientId,
    ),
    /Unable to verify/,
  );
});
test("local lookup rejects absent, damaged, and mismatched identifiers", async () => {
  assert.equal(await lookupPatient(null, storage(), "UNKNOWN"), null);
  for (const value of ["{bad", "null", JSON.stringify({ ...original, patientId: "OTHER" })]) {
    assert.equal(await lookupPatient(null, { getItem: () => value }, original.patientId), null);
  }
});

test("patient lookup retries a temporary failure and trims the QR identifier", async () => {
  const { client, calls } = mock({});
  let attempts = 0;
  client.maybeSingle = async () =>
    ++attempts === 1
      ? { data: null, error: { message: "Network unavailable" }, status: 0 }
      : { data: row, error: null, status: 200 };
  assert.equal((await lookupPatient(client, storage(), ` ${original.patientId} `)).name, row.name);
  assert.equal(attempts, 2);
  assert.equal(calls.find((call) => call[0] === "eq")[2], original.patientId);
});

test("permission errors do not masquerade as an absent patient or use cached data", async () => {
  const { client, calls } = mock({ data: null, error: { message: "Forbidden" }, status: 403 });
  await assert.rejects(lookupPatient(client, storage(), original.patientId), /Unable to verify/);
  assert.equal(calls.filter((call) => call[0] === "from").length, 1);
});

test("stalled requests time out, retry once, then report verification failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { client, calls } = mock({});
  client.maybeSingle = () => new Promise(() => {});
  const pending = assert.rejects(
    lookupPatient(client, storage(), original.patientId),
    /Unable to verify/,
  );
  t.mock.timers.tick(12000);
  await new Promise(setImmediate);
  t.mock.timers.tick(12000);
  await pending;
  const signals = calls.filter((call) => call[0] === "abortSignal").map((call) => call[1]);
  assert.equal(signals.length, 2);
  assert.ok(signals.every((signal) => signal.aborted));
});
