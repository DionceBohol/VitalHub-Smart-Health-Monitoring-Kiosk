import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const ALL_COURSES = "__all_courses__";

/** Consistent keyboard-accessible course menu with a bounded, scrollable popup. */
export default function CourseSelect({
  id,
  value,
  onChange,
  options,
  required = false,
  disabled = false,
  allOption,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  required?: boolean;
  disabled?: boolean;
  allOption?: boolean;
  className?: string;
}) {
  return (
    <Select
      value={allOption && !value ? ALL_COURSES : value}
      onValueChange={(next) => onChange(next === ALL_COURSES ? "" : next)}
      required={required}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        aria-label="Department / Course"
        aria-required={required || undefined}
        className={`min-w-0 text-left data-[size=default]:h-auto ${className || ""}`}
      >
        <span className="min-w-0 flex-1 truncate">
          <SelectValue placeholder="Select department / course" />
        </span>
      </SelectTrigger>
      <SelectContent
        position="popper"
        sideOffset={4}
        collisionPadding={12}
        className="border-slate-300 bg-white text-slate-800 shadow-lg"
        style={{
          width: "var(--radix-select-trigger-width)",
          maxWidth: "calc(100vw - 24px)",
          maxHeight: "min(20rem, var(--radix-select-content-available-height))",
        }}
      >
        {allOption && (
          <SelectItem
            value={ALL_COURSES}
            className="min-h-10 whitespace-normal break-words focus:bg-sky-100"
          >
            All departments / courses
          </SelectItem>
        )}
        {options.map((option) => (
          <SelectItem
            key={option}
            value={option}
            textValue={option === "__unspecified__" ? "Not specified" : option}
            className="min-h-10 whitespace-normal break-words focus:bg-sky-100"
          >
            {option === "__unspecified__" ? "Not specified" : option}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
