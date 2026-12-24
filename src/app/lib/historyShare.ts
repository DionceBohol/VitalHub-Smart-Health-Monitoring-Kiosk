export type SharedMeasurement = {
  completed_at: string;
  temperature: number | null;
  systolic: number | null;
  diastolic: number | null;
  heart_rate: number | null;
  spo2: number | null;
  height: number | null;
  weight: number | null;
};
export type SharedHistory = { records: SharedMeasurement[]; expiresAt: number };

export function phoneHistoryUrl(origin: string, token: string) {
  const url = new URL("/phone-history", origin);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    ["localhost", "0.0.0.0", "[::1]"].includes(url.hostname) ||
    /^127\./.test(url.hostname)
  )
    throw new Error("Choose the kiosk’s Wi-Fi address to create a phone link.");
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid history link.");
  url.hash = token;
  return url.href;
}

export async function shareResponse(response: Response) {
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("Phone sharing is unavailable. Ask staff to restart the updated web server.");
  }
  if (!response.ok) throw new Error(body.error || "Unable to open history.");
  return body;
}
