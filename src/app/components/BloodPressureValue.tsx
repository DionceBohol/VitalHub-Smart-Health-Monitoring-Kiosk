import { bloodPressureRange } from "../lib/readingRange";

export default function BloodPressureValue({
  systolic,
  diastolic,
}: {
  systolic: number | null | undefined;
  diastolic: number | null | undefined;
}) {
  return (
    <>
      {(["systolic", "diastolic"] as const).map((kind, index) => {
        const value = kind === "systolic" ? systolic : diastolic;
        const range = bloodPressureRange(kind, value);
        return (
          <span key={kind}>
            {index > 0 && <span className="text-slate-500">/</span>}
            <span
              className={range.className}
              title={`${kind}: ${range.label}`}
              aria-label={`${kind}: ${value ?? "No reading"}, ${range.label}`}
            >
              {typeof value === "number" && Number.isFinite(value) && value > 0 ? value : "—"}
            </span>
          </span>
        );
      })}
    </>
  );
}
