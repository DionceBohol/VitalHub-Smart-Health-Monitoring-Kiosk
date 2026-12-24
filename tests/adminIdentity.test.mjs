import { test } from "node:test";
import assert from "node:assert/strict";
import { adminDisplayName, adminLoginEmail, hasAdminAccess } from "../src/app/lib/adminIdentity.ts";

test("username login normalizes case but rejects arbitrary email/domain inputs", () => {
  assert.equal(adminLoginEmail(" Demostaff "), "demostaff@admin.vitalhub.invalid");
  for (const value of ["", "ab", "admin@example.com", "../admin", "a b c", "a".repeat(41)])
    assert.throws(() => adminLoginEmail(value));
});
test("admin access requires verified identity and explicit server approval", async () => {
  let rpcCalls = 0;
  const client = (user, approval, authError = null, rpcError = null) => ({
    auth: { getUser: async () => ({ data: { user }, error: authError }) },
    rpc: async (name) => {
      assert.equal(name, "is_portal_admin");
      rpcCalls++;
      return { data: approval, error: rpcError };
    },
  });
  assert.equal(await hasAdminAccess(null), false);
  assert.equal(await hasAdminAccess(client(null, true)), false);
  assert.equal(await hasAdminAccess(client({ id: "admin" }, true, "expired")), false);
  assert.equal(rpcCalls, 0);
  assert.equal(await hasAdminAccess(client({ id: "admin" }, false)), false);
  assert.equal(await hasAdminAccess(client({ id: "admin" }, "true")), false);
  assert.equal(
    await hasAdminAccess(client({ id: "admin" }, true, null, "missing function")),
    false,
  );
  assert.equal(
    await hasAdminAccess({
      auth: {
        getUser: async () => {
          throw new Error("offline");
        },
      },
    }),
    false,
  );
  assert.equal(await hasAdminAccess(client({ id: "admin" }, true)), true);
});

test("admin display names use only recognized login aliases", () => {
  assert.equal(adminDisplayName(adminLoginEmail("Demostaff")), "Demostaff");
  for (const email of [undefined, "a@admin.vitalhub.invalid", "name@example.org"])
    assert.equal(adminDisplayName(email), "Staff");
});
