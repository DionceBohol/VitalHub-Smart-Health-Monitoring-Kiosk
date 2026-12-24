import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHistoryShareMiddleware, sanitizeHistory } from "../server/historySharePlugin.mjs";
import { phoneHistoryUrl } from "../src/app/lib/historyShare.ts";

const record = {
  completed_at: "2026-11-23T03:00:00Z",
  temperature: 36.6,
  systolic: 115,
  diastolic: 75,
  heart_rate: 80,
  spo2: 98,
  height: 170,
  weight: 65,
};
test("phone URL uses a LAN host and keeps the access token in the fragment", () => {
  const token = "a".repeat(64);
  assert.equal(
    phoneHistoryUrl("http://192.168.1.28:5173", token),
    `http://192.168.1.28:5173/phone-history#${token}`,
  );
  for (const origin of [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://[::1]:5173",
    "ftp://192.168.1.28",
  ])
    assert.throws(() => phoneHistoryUrl(origin, token));
});
test("snapshots contain measurements only and reject incomplete or invalid data", () => {
  const result = sanitizeHistory({
    records: [{ ...record, patient_id: "SECRET", name: "SECRET", dob: "SECRET" }],
  });
  assert.equal(JSON.stringify(result).includes("SECRET"), false);
  assert.throws(() => sanitizeHistory({ records: [{ ...record, completed_at: null }] }));
  assert.throws(() => sanitizeHistory({ records: [{ ...record, systolic: "115" }] }));
  assert.throws(() => sanitizeHistory({ records: [] }));
});
test("HTTP shares isolate two patients, expire, reject cross-origin writes and never lookup patient IDs", async (t) => {
  let now = 1000;
  const handler = createHistoryShareMiddleware({
    now: () => now,
    interfaces: () => ({ wifi: [{ family: "IPv4", internal: false, address: "192.168.1.28" }] }),
  });
  const server = createServer((req, res) =>
    handler(req, res, () => {
      res.statusCode = 404;
      res.end();
    }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const origin = `http://127.0.0.1:${server.address().port}`;
  const create = (value, source = origin) =>
    fetch(origin + "/api/history-share", {
      method: "POST",
      headers: { Origin: source, "Content-Type": "application/json" },
      body: JSON.stringify({ records: [value] }),
    });
  const first = await create(record).then((r) => r.json());
  const second = await create({ ...record, heart_rate: 92 }).then((r) => r.json());
  assert.notEqual(first.token, second.token);
  assert.match(first.token, /^[a-f0-9]{64}$/);
  const read = (token) =>
    fetch(origin + "/api/history-share", { headers: { Authorization: `Bearer ${token}` } });
  const response = await read(first.token);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).records[0].heart_rate, 80);
  assert.equal((await read(second.token).then((r) => r.json())).records[0].heart_rate, 92);
  assert.equal((await read("student-123")).status, 404);
  assert.equal((await create(record, "http://other.example")).status, 403);
  assert.equal((await fetch(origin + "/api/history-share?patient_id=123")).status, 404);
  now += 15 * 60 * 1000;
  assert.equal((await read(first.token)).status, 404);
});
