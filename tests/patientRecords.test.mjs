import { test } from "node:test";
import assert from "node:assert/strict";
import {
  departmentOptions,
  filterPatients,
  searchPatientRecords,
  readLocalPatients,
  UNSPECIFIED_DEPARTMENT,
} from "../src/app/lib/patientRecordsView.ts";
import { loadPatientMeasurementPage } from "../src/app/lib/patientMeasurementHistory.ts";
import { loadSharedPatients } from "../src/app/lib/patientRecords.ts";

const patients = [
  { patientId: "A", department: "BS Computer Science" },
  { patientId: "B", department: " BS Information Technology " },
  { patientId: "C" },
  { patientId: "D", department: "   " },
];
const searchablePatients = [
  {
    patientId: "2026-3",
    name: "Zoe Cruz",
    email: "zoe.student@asiancollege.edu.ph",
    department: "BS Accountancy",
  },
  {
    patientId: "2026-2",
    name: " maria  Santos ",
    email: "MSantos.student@asiancollege.edu.ph",
    department: "BS Computer Science",
  },
  {
    patientId: "2026-1",
    name: "Ana Cruz",
    email: "ana.student@asiancollege.edu.ph",
    department: "BS Computer Science",
  },
];
test("patient search matches partial name, email or school ID without case/space sensitivity", () => {
  for (const query of ["MARIA SANTOS", " msantos.STUDENT@ ", "2026-2"]) {
    assert.deepEqual(
      searchPatientRecords(searchablePatients, "", query).map((p) => p.patientId),
      ["2026-2"],
    );
  }
  assert.deepEqual(
    searchPatientRecords(searchablePatients, "", "cruz").map((p) => p.patientId),
    ["2026-1", "2026-3"],
  );
  assert.deepEqual(searchPatientRecords(searchablePatients, "", "%"), []);
});
test("patient search combines with course filter and handles no results", () => {
  assert.deepEqual(
    searchPatientRecords(searchablePatients, "BS Computer Science", "cruz").map((p) => p.patientId),
    ["2026-1"],
  );
  assert.deepEqual(searchPatientRecords(searchablePatients, "BS Accountancy", "maria"), []);
  assert.deepEqual(searchPatientRecords([], "", ""), []);
});
test("blank search sorts all patients A-Z without changing the source array", () => {
  const before = searchablePatients.map((p) => p.patientId);
  assert.deepEqual(
    searchPatientRecords(searchablePatients, "", "   ").map((p) => p.patientId),
    ["2026-1", "2026-2", "2026-3"],
  );
  assert.deepEqual(
    searchablePatients.map((p) => p.patientId),
    before,
  );
});
test("sort uses Patient ID for tied names and reflects updated patient info", () => {
  const tied = [{ ...searchablePatients[0], name: "Ana Cruz" }, searchablePatients[2]];
  assert.deepEqual(
    searchPatientRecords(tied, "", "").map((p) => p.patientId),
    ["2026-1", "2026-3"],
  );
  const edited = searchablePatients.map((p) =>
    p.patientId === "2026-3" ? { ...p, name: "Aaron Cruz" } : p,
  );
  assert.deepEqual(
    searchPatientRecords(edited, "", "").map((p) => p.patientId),
    ["2026-3", "2026-1", "2026-2"],
  );
});
test("department filter supports all, exact course, missing department and no matches", () => {
  assert.equal(filterPatients(patients, "").length, 4);
  assert.deepEqual(
    filterPatients(patients, "BS Information Technology").map((p) => p.patientId),
    ["B"],
  );
  assert.deepEqual(
    filterPatients(patients, UNSPECIFIED_DEPARTMENT).map((p) => p.patientId),
    ["C", "D"],
  );
  assert.deepEqual(filterPatients(patients, "BS Accountancy"), []);
  assert.equal(patients.length, 4);
});
test("course options include standard courses, faculty/staff and legacy values without duplicates", () => {
  const options = departmentOptions([...patients, { department: "Legacy course" }]);
  assert.equal(options.length, 19);
  assert.ok(options.includes("Faculty and Staff"));
  assert.equal(options[options.indexOf("BS Tourism Management") + 1], "BS Hospitality Management");
  assert.ok(options.includes("Legacy course"));
  assert.equal(options.filter((v) => v === "BS Computer Science").length, 1);
});
test("diplomas and senior high strands are selectable and filterable by exact course", () => {
  const added = [
    "Diploma in Information Technology",
    "Diploma in Hospitality Technology",
    "Accountancy, Business & Management (ABM) Strand",
    "General Academic Strand (GAS)",
    "Humanities & Social Sciences (HUMSS) Strand",
    "Science, Technology, Engineering & Mathematics (STEM) Strand",
    "Information and Communications Technology (ICT) Strand",
  ];
  const records = added.map((department, i) => ({ patientId: String(i), department }));
  for (const course of added) {
    assert.ok(departmentOptions([]).includes(course));
    assert.equal(filterPatients(records, course).length, 1);
  }
});
test("BS Business Administration majors replace the old default while preserving legacy records", () => {
  const options = departmentOptions([]);
  for (const major of ["Financial Management", "Marketing Management", "Operations Management"]) {
    assert.ok(options.includes(`BS Business Administration – ${major}`));
  }
  assert.equal(options.includes("BS Financial Management"), false);
  const legacy = { patientId: "OLD", department: "BS Financial Management" };
  const current = {
    patientId: "NEW",
    department: "BS Business Administration – Financial Management",
  };
  assert.ok(departmentOptions([legacy, current]).includes("BS Financial Management"));
  assert.deepEqual(filterPatients([legacy, current], current.department), [current]);
  assert.deepEqual(filterPatients([legacy, current], legacy.department), [legacy]);
});
test("local patient reader preserves department, ignores damaged entries, and sorts newest first", () => {
  const base = {
    name: "Test Patient",
    email: "test@example.invalid",
    dob: "2000-01-01",
    qrId: "TEST",
  };
  const entries = new Map([
    [
      "vitalhub.patient.A",
      JSON.stringify({
        ...base,
        patientId: "A",
        department: "BS Accountancy",
        registeredAt: "2026-01-01",
      }),
    ],
    ["vitalhub.patient.B", JSON.stringify({ ...base, patientId: "B", registeredAt: "2026-02-01" })],
    ["vitalhub.patient.invalid", "{bad"],
    ["vitalhub.patient.null", "null"],
    ["unrelated", JSON.stringify({ ...base, patientId: "C", registeredAt: "2026-03-01" })],
  ]);
  const result = readLocalPatients({
    length: entries.size,
    key: (i) => [...entries.keys()][i],
    getItem: (key) => entries.get(key),
  });
  assert.deepEqual(
    result.map((p) => p.patientId),
    ["B", "A"],
  );
  assert.equal(result[1].department, "BS Accountancy");
});

function mockClient(response) {
  const calls = [];
  const query = {};
  for (const method of ["from", "select", "eq", "order", "range"])
    query[method] = (...args) => {
      calls.push([method, ...args]);
      return query;
    };
  query.abortSignal = async (signal) => {
    calls.push(["abortSignal", signal]);
    return response;
  };
  return { client: query, calls };
}
test("history query is scoped to the selected patient, newest first, with cancellable pagination", async () => {
  const { client, calls } = mockClient({
    data: Array.from({ length: 21 }, (_, i) => ({ id: String(i) })),
    error: null,
  });
  const signal = new AbortController().signal;
  const result = await loadPatientMeasurementPage(client, "PATIENT-B", 1, signal);
  assert.equal(result.records.length, 20);
  assert.equal(result.hasMore, true);
  assert.deepEqual(
    calls.find((c) => c[0] === "eq"),
    ["eq", "patient_id", "PATIENT-B"],
  );
  assert.deepEqual(
    calls.find((c) => c[0] === "range"),
    ["range", 20, 40],
  );
  assert.deepEqual(
    calls.filter((c) => c[0] === "order"),
    [
      ["order", "created_at", { ascending: false }],
      ["order", "id", { ascending: false }],
    ],
  );
  assert.deepEqual(calls.at(-1), ["abortSignal", signal]);
  // Wildcard includes bp_prototype after migration while older schemas still
  // return existing history instead of failing on an unknown optional column.
  assert.equal(calls.find((c) => c[0] === "select")[1], "*");
});
test("history distinguishes an empty result from a database failure", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(
    await loadPatientMeasurementPage(mockClient({ data: [], error: null }).client, "A", 0, signal),
    { records: [], hasMore: false },
  );
  await assert.rejects(
    loadPatientMeasurementPage(
      mockClient({ data: null, error: new Error("Connection failed") }).client,
      "A",
      0,
      signal,
    ),
    /Connection failed/,
  );
});

test("shared registry loads every page and maps database fields for filtering and QR details", async () => {
  const row = {
    patient_id: "A",
    name: "Test",
    email: "test@example.invalid",
    dob: "2000-01-01",
    qr_id: "QR-A",
    registered_at: "2026-01-01",
    department: "BS Accountancy",
    contact: null,
    gender: null,
  };
  const { client, calls } = mockClient(null);
  let page = 0;
  client.abortSignal = async () => ({
    error: null,
    data:
      page++ === 0
        ? Array.from({ length: 200 }, (_, i) => ({ ...row, patient_id: String(i) }))
        : [{ ...row, patient_id: "LAST" }],
  });
  const result = await loadSharedPatients(client, new AbortController().signal);
  assert.equal(result.length, 201);
  assert.deepEqual(
    calls.filter((c) => c[0] === "range"),
    [
      ["range", 0, 199],
      ["range", 200, 399],
    ],
  );
  assert.equal(result[200].patientId, "LAST");
  assert.equal(result[200].qrId, "QR-A");
  assert.equal(result[200].department, "BS Accountancy");
  assert.equal(result[200].type, "vitalhub.patient");
});

test("shared registry distinguishes empty data, failures, and cancelled requests", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(
    await loadSharedPatients(mockClient({ data: [], error: null }).client, signal),
    [],
  );
  await assert.rejects(
    loadSharedPatients(
      mockClient({ data: null, error: new Error("Access denied") }).client,
      signal,
    ),
    /Access denied/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    loadSharedPatients(mockClient({ data: [], error: null }).client, controller.signal),
    { name: "AbortError" },
  );
});
