import { ArrowLeft } from "lucide-react";

export default function BackToMeasurements({
  onClick,
  disabled = false,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="mb-5 flex min-h-11 items-center gap-2 rounded-xl bg-slate-100 px-4 py-2 font-semibold text-slate-700 enabled:hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
    >
      <ArrowLeft className="h-5 w-5 shrink-0" /> Back to measurements
    </button>
  );
}
