import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { CheckCircle2, User, Calendar, IdCard, Mail } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import KioskLayout from "../components/KioskLayout";
import { findRegisteredPatient, parsePatientQrPayload, type PatientQrData } from "../lib/patientQr";
import { clearBpPulse } from "../lib/bpPulseSession";
import { clearCheckupFlow } from "../lib/checkupFlow";

// USB QR scanners emulate a US-layout keyboard.  Reading `event.key` directly
// makes JSON QR codes fail on kiosks configured with a different keyboard
// layout because characters such as {, ", : and , are remapped by the OS.
const US_KEYBOARD_CHARACTERS: Record<string, readonly [string, string]> = {
  Backquote: ["`", "~"],
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
};

// Some scanners are programmed for French AZERTY keyboard emulation. When
// read by a US-configured Pi, their QR-safe Base32 characters are transformed
// (for example 2 -> @, 3 -> #, M -> :). Keep this compatibility conversion
// separate and use it only if the normal US scanner value is not valid.
const FRENCH_AZERTY_TO_QR_CHARACTER: Record<string, string> = {
  "@": "2",
  "#": "3",
  $: "4",
  "%": "5",
  "^": "6",
  "&": "7",
  A: "Q",
  Q: "A",
  W: "Z",
  Z: "W",
  ":": "M",
};

function frenchAzertyScannerValue(value: string) {
  return Array.from(
    value,
    (character) => FRENCH_AZERTY_TO_QR_CHARACTER[character] ?? character,
  ).join("");
}

function scannerCharacter(event: KeyboardEvent): string | null {
  const letter = /^Key([A-Z])$/.exec(event.code);
  if (letter) return event.shiftKey ? letter[1] : letter[1].toLowerCase();

  const digit = /^Digit([0-9])$/.exec(event.code);
  if (digit) {
    const shifted = ")!@#$%^&*(";
    return event.shiftKey ? shifted[Number(digit[1])] : digit[1];
  }

  if (event.code === "Space") return " ";
  const punctuation = US_KEYBOARD_CHARACTERS[event.code];
  return punctuation ? punctuation[event.shiftKey ? 1 : 0] : null;
}

export default function UserVerification() {
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const [isVerifying, setIsVerifying] = useState(false);
  const [barcode, setBarcode] = useState<string | null>(null);
  const [patient, setPatient] = useState<PatientQrData | null>(null);
  const [scanMessage, setScanMessage] = useState("Scan your QR code to begin");
  const [scanFailure, setScanFailure] = useState("");
  const barcodeBuffer = useRef("");
  const keyboardBuffer = useRef("");
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const continueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rejectionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // GOOJPRT USB scanners operate as a keyboard and usually send Enter after a scan.
  useEffect(() => {
    let active = true;
    let scanVersion = 0;
    const returnToWaiting = () => {
      setBarcode(null);
      setPatient(null);
      setIsVerifying(false);
      setScanMessage("Scan your QR code to begin");
      setScanFailure("");
      sessionStorage.removeItem("scannedBarcode");
      sessionStorage.removeItem("scannedPatient");
    };
    const resetAfterRejection = (version: number) => {
      if (rejectionTimer.current) clearTimeout(rejectionTimer.current);
      rejectionTimer.current = setTimeout(() => {
        if (active && version === scanVersion) returnToWaiting();
      }, 3000);
    };
    const finishScan = async () => {
      const scannedValue = barcodeBuffer.current.trim();
      const keyboardValue = keyboardBuffer.current.trim();
      barcodeBuffer.current = "";
      keyboardBuffer.current = "";
      if (!scannedValue) return;
      const version = ++scanVersion;
      if (rejectionTimer.current) clearTimeout(rejectionTimer.current);
      clearBpPulse(sessionStorage);
      clearCheckupFlow(sessionStorage);
      // A new scan always starts a separate check-up; retain no previous
      // patient's local readings or draft Supabase record identifier.
      sessionStorage.removeItem("measurements");
      sessionStorage.removeItem("activeCheckupId");

      if (resetTimer.current) clearTimeout(resetTimer.current);
      if (continueTimer.current) clearTimeout(continueTimer.current);
      setPatient(null);
      setIsVerifying(true);
      setScanFailure("");
      setScanMessage("Checking Patient Records. A slow connection may take a moment…");
      setBarcode(scannedValue);
      const qrPatient =
        parsePatientQrPayload(scannedValue) ??
        parsePatientQrPayload(frenchAzertyScannerValue(scannedValue)) ??
        parsePatientQrPayload(keyboardValue);
      if (!qrPatient) {
        setIsVerifying(false);
        setScanFailure("QR code not recognized");
        setScanMessage(
          "The scan could not be read as a VitalHub patient QR code. Please scan the full code again.",
        );
        resetAfterRejection(version);
        return;
      }
      let scannedPatient: PatientQrData | null = null;
      try {
        scannedPatient = qrPatient ? await findRegisteredPatient(qrPatient) : null;
      } catch (issue) {
        if (!active || version !== scanVersion) return;
        sessionStorage.removeItem("scannedPatient");
        setIsVerifying(false);
        setScanFailure("Verification unavailable");
        setScanMessage(
          issue instanceof Error && issue.message.startsWith("Unable to verify the patient.")
            ? issue.message
            : "Unable to verify the patient. Check this device's internet connection and scan again.",
        );
        resetAfterRejection(version);
        return;
      }
      if (!active || version !== scanVersion) return;
      setPatient(scannedPatient);
      sessionStorage.setItem("scannedBarcode", scannedValue);
      if (scannedPatient) sessionStorage.setItem("scannedPatient", JSON.stringify(scannedPatient));
      else sessionStorage.removeItem("scannedPatient");
      setIsVerifying(false);
      setScanFailure(scannedPatient ? "" : "Patient record not found");
      setScanMessage(
        scannedPatient
          ? "Registered patient found. Continuing..."
          : "No matching record was returned. Check the Patient ID in Patient Records and database access.",
      );
      if (scannedPatient) {
        if (continueTimer.current) clearTimeout(continueTimer.current);
        continueTimer.current = setTimeout(() => navigate("/instructions"), 900);
      } else {
        resetAfterRejection(version);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === "Enter") {
        finishScan();
        return;
      }
      const character = scannerCharacter(event) ?? (event.key.length === 1 ? event.key : null);
      if (!character) return;

      // A new scan supersedes any previous lookup, error timeout or redirect.
      if (!barcodeBuffer.current) {
        scanVersion++;
        if (rejectionTimer.current) clearTimeout(rejectionTimer.current);
        if (continueTimer.current) clearTimeout(continueTimer.current);
        returnToWaiting();
      }
      barcodeBuffer.current += character;
      keyboardBuffer.current += event.key.length === 1 ? event.key : character;
      setScanMessage("Reading QR code...");
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => {
        barcodeBuffer.current = "";
        keyboardBuffer.current = "";
        setScanMessage("Scan your QR code to begin");
      }, 2000);
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
      if (resetTimer.current) clearTimeout(resetTimer.current);
      if (continueTimer.current) clearTimeout(continueTimer.current);
      if (rejectionTimer.current) clearTimeout(rejectionTimer.current);
    };
  }, []);

  const handleConfirm = () => {
    if (!patient || isVerifying) return;
    navigate("/instructions");
  };

  return (
    <KioskLayout background="muted-blue">
      <div className="mx-auto grid h-full max-w-6xl grid-cols-[0.85fr_1.15fr] gap-4">
        <section className="flex flex-col justify-center rounded-3xl bg-[#0f2557] p-8 text-center text-white shadow-xl">
          <div
            role="status"
            aria-label={
              patient && !isVerifying
                ? "QR code verified"
                : isVerifying
                  ? "Verifying QR code"
                  : "Waiting for a valid QR code"
            }
            className="mx-auto flex h-16 w-24 items-center justify-center gap-3"
          >
            {patient && !isVerifying ? (
              <CheckCircle2 aria-hidden="true" className="h-16 w-16 text-emerald-400" />
            ) : (
              [0, 1, 2].map((dot) => (
                <motion.span
                  key={dot}
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 rounded-full bg-yellow-300 shadow-[0_0_14px_rgba(253,224,71,0.5)]"
                  animate={
                    reduceMotion
                      ? { y: 0, scale: 1, opacity: [0.5, 1, 0.5] }
                      : {
                          y: [0, -16, 0, 0],
                          scale: [1, 1.15, 1, 1],
                          opacity: [0.55, 1, 0.55, 0.55],
                        }
                  }
                  transition={{
                    duration: reduceMotion ? 2 : 1.05,
                    repeat: Infinity,
                    delay: dot * 0.16,
                    ease: "easeInOut",
                  }}
                />
              ))
            )}
          </div>
          <h1 className="mt-5 text-3xl font-bold">
            {isVerifying
              ? "Verifying QR Code"
              : patient
                ? "QR Code Verified"
                : barcode
                  ? "Please Scan Again"
                  : "Scan Your QR Code"}
          </h1>
          <p className="mt-3 text-lg text-sky-100">
            {isVerifying
              ? scanMessage
              : barcode
                ? scanMessage
                : "Use the connected USB QR code scanner"}
          </p>
          <p className="mt-8 text-sm text-sky-200">Keep this screen open while scanning.</p>
        </section>
        <section className="flex flex-col rounded-3xl bg-white p-7 shadow-xl">
          <div className="flex items-center gap-3 border-b border-slate-200 pb-4">
            <div className="rounded-2xl bg-blue-100 p-3">
              <User className="h-7 w-7 text-blue-600" />
            </div>
            <div className="min-w-0">
              <p className="text-base text-slate-500">Patient name</p>
              <h2 className="break-words text-3xl font-bold leading-tight text-slate-900">
                {isVerifying
                  ? "Verifying patient…"
                  : (patient?.name ?? (barcode ? scanFailure : "Waiting for scan"))}
              </h2>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-5 py-5 text-base">
            <div className="flex min-w-0 gap-2">
              <IdCard className="h-5 w-5 shrink-0 text-slate-400" />
              <div className="min-w-0">
                <p className="text-slate-500">Patient ID</p>
                <b className="break-all">{patient?.patientId ?? "—"}</b>
              </div>
            </div>
            <div className="flex min-w-0 gap-2">
              <Mail className="h-5 w-5 shrink-0 text-slate-400" />
              <div className="min-w-0">
                <p className="text-slate-500">Email</p>
                <b className="break-all">{patient?.email || "Not provided"}</b>
              </div>
            </div>
            <div className="flex gap-2">
              <Calendar className="h-5 w-5 shrink-0 text-slate-400" />
              <div>
                <p className="text-slate-500">Date of birth</p>
                <b>{patient?.dob || "Not provided"}</b>
              </div>
            </div>
          </div>
          <div className="min-h-0 overflow-y-auto rounded-xl bg-slate-50 p-3">
            <p className="text-sm text-slate-500">Scanned code</p>
            <p className="mt-1 max-h-20 overflow-y-auto break-all font-mono text-sm text-slate-700">
              {barcode ?? "—"}
            </p>
          </div>
          <div className="mt-auto pt-4">
            <button
              onClick={handleConfirm}
              disabled={!patient || isVerifying}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 font-bold text-white disabled:bg-slate-300"
            >
              {patient && !isVerifying && <CheckCircle2 className="h-5 w-5" />} Continue
            </button>
          </div>
        </section>
      </div>
    </KioskLayout>
  );
}
