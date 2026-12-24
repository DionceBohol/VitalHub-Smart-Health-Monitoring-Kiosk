type Props = {
  seconds: number;
  totalSeconds: number;
  compact?: boolean;
  label?: string;
};

export default function MeasurementCountdown({
  seconds,
  totalSeconds,
  compact = false,
  label = "Keep still",
}: Props) {
  const remaining = Math.max(0, Math.min(seconds, totalSeconds));
  const circumference = 2 * Math.PI * 44;
  return (
    <div
      className="flex flex-col items-center gap-1"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div
        className={`relative shrink-0 ${compact ? "h-20 w-20" : "h-28 w-28"}`}
        aria-label={`${remaining} seconds remaining`}
      >
        <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            className="opacity-15"
          />
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke="currentColor"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - remaining / totalSeconds)}
            className="transition-[stroke-dashoffset] duration-300 motion-reduce:transition-none"
          />
        </svg>
        <div
          className="absolute inset-0 flex flex-col items-center justify-center"
          aria-hidden="true"
        >
          <span
            className={`font-bold leading-none tabular-nums ${compact ? "text-3xl" : "text-5xl"}`}
          >
            {remaining}
          </span>
          <span className="mt-1 text-xs">sec</span>
        </div>
      </div>
      <p className="text-sm font-medium">{label}</p>
    </div>
  );
}
