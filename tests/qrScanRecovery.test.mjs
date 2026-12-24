import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { transformSync } from "esbuild";

const code = transformSync(
  readFileSync(new URL("../src/app/screens/UserVerification.tsx", import.meta.url), "utf8"),
  {
    loader: "tsx",
    format: "cjs",
    jsx: "automatic",
  },
).code;

function screen(lookup = async () => ({ name: "Sample Patient", patientId: "TEST" })) {
  const state = [],
    timers = new Map(),
    storage = new Map(),
    routes = [];
  let listener,
    cleanup,
    nextId = 0,
    now = 0;
  const imports = {
    react: {
      useState(value) {
        const index = state.length;
        state.push(value);
        return [
          value,
          (next) => {
            state[index] = next;
          },
        ];
      },
      useRef: (current) => ({ current }),
      useEffect: (effect) => {
        cleanup = effect();
      },
    },
    "react/jsx-runtime": { jsx: () => null, jsxs: () => null },
    "react-router": { useNavigate: () => (route) => routes.push(route) },
    "motion/react": { useReducedMotion: () => true, motion: { span: "span" } },
    "../lib/patientQr": {
      parsePatientQrPayload: (value) => (value === "VALID" ? {} : null),
      findRegisteredPatient: lookup,
    },
    "../lib/bpPulseSession": { clearBpPulse() {} },
    "../lib/checkupFlow": { clearCheckupFlow() {} },
  };
  const context = {
    exports: {},
    module: { exports: {} },
    require: (name) => imports[name] ?? {},
    sessionStorage: {
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    window: {
      addEventListener: (_name, fn) => {
        listener = fn;
      },
      removeEventListener: () => {
        listener = null;
      },
    },
    setTimeout: (fn, delay) => {
      const id = ++nextId;
      timers.set(id, { fn, at: now + delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
  };
  vm.runInNewContext(code, context);
  context.module.exports.default();
  return {
    state,
    storage,
    routes,
    timers,
    cleanup: () => cleanup(),
    async scan(value, keyboardValue = value) {
      for (const [index, character] of Array.from(value).entries())
        listener({ key: keyboardValue[index], code: `Key${character}`, shiftKey: true });
      listener({ key: "Enter" });
      await new Promise(setImmediate);
    },
    advance(ms) {
      now += ms;
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id);
          timer.fn();
        }
    },
  };
}

test("rejected QR resets to waiting after three seconds and clears scanned data", async () => {
  const app = screen();
  await app.scan("UNKNOWN");
  assert.equal(app.state[1], "UNKNOWN");
  app.advance(2999);
  assert.equal(app.state[1], "UNKNOWN");
  app.advance(1);
  assert.equal(app.state[1], null);
  assert.equal(app.state[2], null);
  assert.equal(app.storage.has("scannedBarcode"), false);
  assert.deepEqual(app.routes, []);
});

test("a valid rescan cancels the earlier rejection timeout", async () => {
  const app = screen();
  await app.scan("UNKNOWN");
  app.advance(1000);
  await app.scan("VALID");
  app.advance(3000);
  assert.equal(app.state[2].name, "Sample Patient");
  assert.deepEqual(app.routes, ["/instructions"]);
});

test("an older asynchronous lookup cannot overwrite a newer rejected scan", async () => {
  let resolve;
  const app = screen(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await app.scan("VALID");
  await app.scan("UNKNOWN");
  resolve({ name: "Older Patient" });
  await new Promise(setImmediate);
  assert.equal(app.state[2], null);
  app.advance(3000);
  assert.equal(app.state[1], null);
  assert.deepEqual(app.routes, []);
});

test("lookup failure recovers and unmount cancels pending resets", async () => {
  const app = screen(async () => {
    throw new Error("offline");
  });
  await app.scan("VALID");
  assert.match(app.state[3], /Unable to verify/);
  assert.equal(app.state[4], "Verification unavailable");
  app.advance(3000);
  assert.equal(app.state[1], null);
  await app.scan("UNKNOWN");
  app.cleanup();
  assert.equal(app.timers.size, 0);
});

test("a slow lookup stays verifying and can still succeed after the rejection reset interval", async () => {
  let resolve;
  const app = screen(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await app.scan("VALID");
  app.advance(5000);
  assert.equal(app.state[0], true);
  assert.equal(app.state[1], "VALID");
  assert.equal(app.state[4], "");
  resolve({ name: "Verified Patient" });
  await new Promise(setImmediate);
  assert.equal(app.state[2].name, "Verified Patient");
});

test("malformed scan, missing record, and connection failure are distinct", async () => {
  const app = screen(async () => null);
  await app.scan("UNKNOWN");
  assert.equal(app.state[4], "QR code not recognized");
  await app.scan("VALID");
  assert.equal(app.state[4], "Patient record not found");
});

test("scanner keyboard text is accepted when physical key mapping differs", async () => {
  const app = screen();
  await app.scan("OTHER", "VALID");
  assert.equal(app.state[2].name, "Sample Patient");
});
