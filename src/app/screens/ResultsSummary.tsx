import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { Activity, ArrowLeft, Heart, Scan, Ruler, Thermometer, Weight } from "lucide-react";
import KioskLayout from "../components/KioskLayout";
import BloodPressureValue from "../components/BloodPressureValue";
import HistoryShareQr from "../components/HistoryShareQr";
import { healthComments } from "../lib/healthComments";
import { readingRange } from "../lib/readingRange";
import { calculateAge, CLINIC_TIME_ZONE } from "../lib/medicalCertificateData";
import { clearBpPulse, readBpPreview, type BpPrototypePreview } from "../lib/bpPulseSession";
import {
  clearCheckupFlow,
  completedMeasurements,
  type MeasurementChoice,
} from "../lib/checkupFlow";
import { readMeasurementProgress, type CheckupMeasurements } from "../lib/measurementRecords";

type ResultCard = {
  key: MeasurementChoice | "spo2";
  title: string;
  value: ReactNode;
  unit: string;
  note: string;
  Icon: typeof Activity;
  tone: string;
};

export default function ResultsSummary() {
  const navigate = useNavigate();
  const [measurements, setMeasurements] = useState<CheckupMeasurements>({});
  const [completed, setCompleted] = useState<MeasurementChoice[]>([]);
  const [prototype, setPrototype] = useState<BpPrototypePreview | null>(null);
  const [age, setAge] = useState<number | null>(null);
  useEffect(() => {
    setMeasurements(readMeasurementProgress());
    setCompleted(completedMeasurements(sessionStorage));
    setPrototype(readBpPreview(sessionStorage));
    try {
      const patient = JSON.parse(sessionStorage.getItem("scannedPatient") || "null");
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: CLINIC_TIME_ZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      setAge(calculateAge(patient?.dob || "", today));
    } catch {
      setAge(null);
    }
  }, []);
  const handleFinish = () => {
    clearBpPulse(sessionStorage);
    clearCheckupFlow(sessionStorage);
    // Start a new patient session without clearing unrelated app settings.
    for (const key of ["measurements", "scannedPatient", "scannedBarcode", "activeCheckupId"]) {
      sessionStorage.removeItem(key);
    }
    navigate("/verify", { replace: true });
  };
  const cards: ResultCard[] = [];
  const bloodPressure = measurements.bpPrototype ?? prototype ?? measurements;
  if (completed.includes("bloodPressure"))
    cards.push({
      key: "bloodPressure",
      title: "Blood pressure",
      value: (
        <BloodPressureValue systolic={bloodPressure.systolic} diastolic={bloodPressure.diastolic} />
      ),
      unit: "mmHg",
      note: "Recorded · Prototype",
      Icon: Activity,
      tone: "amber",
    });
  if (completed.includes("temperature") && typeof measurements.temperature === "number")
    cards.push({
      key: "temperature",
      title: "Temperature",
      value: measurements.temperature,
      unit: "°C",
      note: "Recorded",
      Icon: Thermometer,
      tone: "orange",
    });
  if (completed.includes("heartRate") && typeof measurements.heartRate === "number")
    cards.push({
      key: "heartRate",
      title: "Heart rate",
      value: measurements.heartRate,
      unit: "BPM",
      note: "Recorded",
      Icon: Heart,
      tone: "rose",
    });
  if (completed.includes("heartRate") && typeof measurements.spo2 === "number")
    cards.push({
      key: "spo2",
      title: "Oxygen level",
      value: measurements.spo2,
      unit: "% SpO₂",
      note: "Recorded",
      Icon: Heart,
      tone: "rose",
    });
  if (completed.includes("weight") && typeof measurements.weight === "number")
    cards.push({
      key: "weight",
      title: "Weight",
      value: measurements.weight,
      unit: "kg",
      note: "Recorded",
      Icon: Weight,
      tone: "teal",
    });
  if (completed.includes("height") && typeof measurements.height === "number")
    cards.push({
      key: "height",
      title: "Height",
      value: measurements.height,
      unit: "cm",
      note: "Recorded",
      Icon: Ruler,
      tone: "violet",
    });
  const comments = healthComments(measurements, completed, age, prototype);
  return (
    <KioskLayout background="muted-blue">
      <div className="results-summary mx-auto flex h-full min-h-0 max-w-6xl flex-col gap-4">
        <div className="results-summary-panels">
          <section
            aria-labelledby="submitted-readings-title"
            className="results-summary-panel results-summary-readings"
          >
            <h1 id="submitted-readings-title" className="mb-3 text-xl font-bold text-slate-900">
              Your measurements
            </h1>
            {cards.length ? (
              <div className="results-summary-cards">
                {cards.map(({ key, title, value, unit, note, Icon, tone }) => (
                  <section
                    key={key}
                    className={`results-summary-reading rounded-2xl border p-3 shadow-sm result-card-${tone}`}
                  >
                    <div className="flex items-center gap-2">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/70">
                        <Icon className="h-5 w-5" />
                      </div>
                      <h3 className="font-bold text-slate-900">{title}</h3>
                    </div>
                    <p
                      className={`mt-2 text-2xl font-bold tabular-nums ${typeof value === "number" && (key === "temperature" || key === "heartRate" || key === "spo2") ? readingRange(key, value).className : key === "height" || key === "weight" ? "text-blue-700" : "text-slate-900"}`}
                    >
                      {value} <span className="text-sm font-medium">{unit}</span>
                    </p>
                    <p className="mt-1 text-xs font-medium text-slate-700">{note}</p>
                  </section>
                ))}
              </div>
            ) : (
              <p className="rounded-xl bg-slate-50 p-4 text-slate-600">
                No available measurement was completed in this check-up.
              </p>
            )}
          </section>
          <aside
            aria-labelledby="health-comments-title"
            className="results-summary-panel results-summary-comments"
          >
            <HistoryShareQr />
            <h2 id="health-comments-title" className="text-xl font-bold text-white">
              What your readings mean
            </h2>
            <p className="mb-4 mt-1 text-sm leading-relaxed text-slate-200">
              These comments are screening guidance, not a diagnosis or confirmation that you are in
              good health.
            </p>
            <div className="space-y-3">
              {comments.map((comment) => (
                <section
                  key={comment.key}
                  className={`health-comment health-comment-${comment.tone}`}
                >
                  <h3 className="font-bold">{comment.title}</h3>
                  <p className="mt-1 font-semibold">{comment.status}</p>
                  <p className="mt-2 text-sm leading-relaxed">{comment.message}</p>
                </section>
              ))}
            </div>
            <p className="mt-4 text-xs leading-relaxed text-slate-200">
              If you feel unwell, speak to clinic staff even when a reading is in range.
            </p>
          </aside>
        </div>
        <footer className="results-summary-footer flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-2xl bg-white px-5 py-3 shadow-sm">
          <p className="text-sm text-slate-600">Submitted measurements are saved to your record.</p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => navigate("/measurements")}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 font-bold text-slate-700 hover:bg-slate-200"
            >
              <ArrowLeft className="h-5 w-5" /> Back to measurements
            </button>
            <button
              type="button"
              onClick={handleFinish}
              aria-label="Finish and scan the next patient's QR code"
              className="flex min-h-11 shrink-0 items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 font-bold text-white"
            >
              <Scan className="h-5 w-5" /> Finish
            </button>
          </div>
        </footer>
      </div>
    </KioskLayout>
  );
}
