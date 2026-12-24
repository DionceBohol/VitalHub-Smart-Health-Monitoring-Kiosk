import { randomBytes } from "node:crypto";
import { networkInterfaces } from "node:os";

const TTL = 15 * 60 * 1000;
const MAX_BODY = 32768;
// Only these measurements and the visit time may leave the kiosk in a history snapshot.
const fields = ["temperature", "systolic", "diastolic", "heart_rate", "spo2", "height", "weight"];

export function sanitizeHistory(body) {
  if (!body || !Array.isArray(body.records) || !body.records.length || body.records.length > 20)
    throw new Error("Expected 1–20 completed measurements.");
  return {
    records: body.records.map((row) => {
      if (
        !row ||
        typeof row.completed_at !== "string" ||
        !Number.isFinite(Date.parse(row.completed_at))
      )
        throw new Error("Only completed measurements can be shared.");
      const record = { completed_at: new Date(row.completed_at).toISOString() };
      for (const key of fields) {
        const value = row[key];
        if (value != null && (typeof value !== "number" || !Number.isFinite(value) || value < 0))
          throw new Error("Invalid measurement.");
        record[key] = value ?? null;
      }
      return record;
    }),
  };
}

export function createHistoryShareMiddleware({
  now = Date.now,
  interfaces = networkInterfaces,
} = {}) {
  const shares = new Map();
  const send = (res, status, body) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(JSON.stringify(body));
  };
  return async (req, res, next) => {
    const pathname = (req.url || "").split("?")[0];
    if (!pathname.startsWith("/api/history-share")) return next();
    for (const [key, value] of shares) if (value.expiresAt <= now()) shares.delete(key);
    if (pathname === "/api/history-share/addresses" && req.method === "GET") {
      const addresses = [
        ...new Set(
          Object.values(interfaces())
            .flat()
            .filter(
              (i) =>
                i &&
                !i.internal &&
                i.family === "IPv4" &&
                /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address),
            )
            .map((i) => i.address),
        ),
      ];
      return send(res, 200, { addresses });
    }
    if (pathname !== "/api/history-share" || !["POST", "GET"].includes(req.method))
      return send(res, 404, { error: "Not found." });
    if (req.method === "GET") {
      // The phone sends the link fragment as a bearer token so it stays out of request URLs.
      const token = (req.headers.authorization || "").replace(/^Bearer /, "");
      const entry = /^[a-f0-9]{64}$/.test(token) ? shares.get(token) : null;
      return entry
        ? send(res, 200, { ...entry.data, expiresAt: entry.expiresAt })
        : send(res, 404, {
            error:
              "This history link has expired or is unavailable. Scan a new QR code at the kiosk.",
          });
    }
    let origin;
    try {
      origin = new URL(req.headers.origin);
    } catch {
      /* No cross-origin publishing. */
    }
    if (
      !origin ||
      origin.host !== req.headers.host ||
      !["http:", "https:"].includes(origin.protocol)
    )
      return send(res, 403, { error: "Open sharing from the kiosk web app." });
    if (!(req.headers["content-type"] || "").startsWith("application/json"))
      return send(res, 415, { error: "Expected JSON." });
    // Bounded in-memory snapshots; no database credentials or patient lookup endpoint.
    if (shares.size >= 500)
      return send(res, 503, { error: "Sharing is busy. Please try again shortly." });
    try {
      let size = 0,
        raw = "";
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) {
          send(res, 413, { error: "History is too large." });
          return;
        }
        raw += chunk.toString();
      }
      const data = sanitizeHistory(JSON.parse(raw));
      const token = randomBytes(32).toString("hex");
      const expiresAt = now() + TTL;
      shares.set(token, { data, expiresAt });
      return send(res, 201, { token, expiresAt });
    } catch {
      return send(res, 400, { error: "Unable to share these measurements." });
    }
  };
}

export default function historySharePlugin() {
  return {
    name: "vitalhub-local-history-sharing",
    configureServer(server) {
      server.middlewares.use(createHistoryShareMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createHistoryShareMiddleware());
    },
  };
}
