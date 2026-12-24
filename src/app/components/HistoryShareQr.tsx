import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { supabase } from "../lib/supabase";
import { phoneHistoryUrl, shareResponse } from "../lib/historyShare";
import { isStoredBloodPressure } from "../lib/storedBloodPressure";

export default function HistoryShareQr() {
  const [origins, setOrigins] = useState<string[]>([]);
  const [origin, setOrigin] = useState("");
  const [share, setShare] = useState<{ token: string; expiresAt: number } | null>(null);
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setImage("");
    setShare(null);
    setExpired(false);
    (async () => {
      let publicOrigin = import.meta.env.VITE_PATIENT_HISTORY_ORIGIN?.trim() || location.origin;
      try {
        phoneHistoryUrl(publicOrigin, "0".repeat(64));
        setOrigins([publicOrigin]);
        setOrigin(publicOrigin);
      } catch {
        const { addresses } = await fetch("/api/history-share/addresses", {
          signal: controller.signal,
        }).then(shareResponse);
        const options = addresses.map(
          (address: string) =>
            `${location.protocol}//${address}${location.port ? ":" + location.port : ""}`,
        );
        if (!options.length)
          throw new Error(
            "No Wi-Fi address found. Ask staff to connect the kiosk to the local network.",
          );
        setOrigins(options);
        setOrigin(options.length === 1 ? options[0] : "");
      }
      const patient = JSON.parse(sessionStorage.getItem("scannedPatient") || "null");
      if (!patient?.patientId || !supabase)
        throw new Error("Saved patient history is unavailable.");
      const { data, error: dbError } = await supabase
        .from("health_measurements")
        .select(
          "id,completed_at,temperature,systolic,diastolic,heart_rate,spo2,height,weight,bp_prototype",
        )
        .eq("patient_id", patient.patientId)
        .not("completed_at", "is", null)
        .order("completed_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(20)
        .abortSignal(controller.signal);
      if (dbError) throw new Error("Unable to load saved history. Please try again.");
      if (!data?.length) throw new Error("Submit a measurement before sharing history.");
      const records = data.map(({ id, bp_prototype, ...record }) => ({
        ...record,
        ...(isStoredBloodPressure(bp_prototype)
          ? { systolic: bp_prototype.systolic, diastolic: bp_prototype.diastolic }
          : {}),
      }));
      const result = await fetch("/api/history-share", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records }),
      }).then(shareResponse);
      if (!controller.signal.aborted) setShare(result);
    })().catch((issue) => {
      if (!controller.signal.aborted) setError(issue.message || "Unable to create QR code.");
    });
    return () => controller.abort();
  }, [refresh]);
  useEffect(() => {
    let cancelled = false;
    setImage("");
    if (origin && share) {
      try {
        QRCode.toDataURL(phoneHistoryUrl(origin, share.token), {
          width: 180,
          margin: 4,
          errorCorrectionLevel: "M",
        })
          .then((value) => {
            if (!cancelled) setImage(value);
          })
          .catch(() => {
            if (!cancelled) setError("Unable to generate the QR code.");
          });
      } catch (issue) {
        setError((issue as Error).message);
      }
    }
    return () => {
      cancelled = true;
    };
  }, [origin, share]);
  useEffect(() => {
    if (!share) return;
    const timer = setTimeout(
      () => {
        setExpired(true);
        setImage("");
      },
      Math.max(0, share.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [share]);
  return (
    <section
      aria-label="Scan to view history"
      className="mb-5 rounded-2xl bg-white p-3 text-slate-900"
    >
      <div className="flex flex-wrap items-center justify-center gap-3">
        {image && !expired && (
          <img
            src={image}
            alt="Scan this QR code to view your measurement history on your phone"
            width={180}
            height={180}
            className="h-[180px] w-[180px] shrink-0"
          />
        )}
        <div className="min-w-0 flex-1 basis-36">
          <h2 className="font-bold text-blue-700">View history on your phone</h2>
          <p className="mt-1 text-sm">Connect to the same Wi-Fi, then scan this code.</p>
          <p className="mt-2 text-xs text-slate-600">
            A copy of your 20 most recent completed check-ups. Link expires after 15 minutes. Keep
            it private.
          </p>
        </div>
      </div>
      {origins.length > 1 && (
        <label className="mt-2 block text-xs text-slate-600">
          Staff: select the kiosk’s Wi-Fi address
          <select
            aria-label="Kiosk Wi-Fi address"
            value={origin}
            onChange={(event) => setOrigin(event.target.value)}
            className="mt-1 w-full rounded border border-slate-300 p-2 text-slate-900"
          >
            <option value="">Choose network address</option>
            {origins.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      )}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      ) : expired ? (
        <p className="mt-2 text-sm">This QR code has expired.</p>
      ) : (
        !image &&
        origin && (
          <p role="status" className="mt-2 text-sm">
            Preparing your QR code…
          </p>
        )
      )}
      {(error || expired) && (
        <button
          type="button"
          onClick={() => setRefresh((value) => value + 1)}
          className="mt-2 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white"
        >
          Generate new QR code
        </button>
      )}
    </section>
  );
}
