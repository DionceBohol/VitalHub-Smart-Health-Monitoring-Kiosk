/** Both ESP32 bridges can run on the Pi. Loopback always means the browser's device. */
export function resolveBpUrl(
  explicit: string | undefined,
  sensorUrl: string | undefined,
  pageHost: string,
): string {
  if (explicit?.trim()) return explicit.trim();
  if (sensorUrl?.trim()) {
    try {
      const url = new URL(sensorUrl.trim());
      if (url.protocol === "ws:" || url.protocol === "wss:") {
        url.port = "8082";
        url.pathname = "/";
        url.search = "";
        url.hash = "";
        return url.toString();
      }
    } catch {
      /* Retain the same-host fallback for older installations. */
    }
  }
  return pageHost ? `ws://${pageHost}:8082` : "";
}
