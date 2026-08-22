import { cn } from "@/lib/utils";

type Props<T extends string> = {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  labels?: Partial<Record<T, string>>;
};

export function SegmentedControl<T extends string>({ value, options, onChange, labels }: Props<T>) {
  return (
    <div role="group" className="flex items-center gap-0.5 rounded-sm border border-border/60 bg-card/60 p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
          className={cn(
            "rounded-sm px-2 py-0.5 font-mono text-micro uppercase tracking-[0.1em] transition-colors",
            value === option
              ? "bg-muted text-foreground"
              : "text-subtle-foreground hover:text-muted-foreground",
          )}
        >
          {labels?.[option] ?? option}
        </button>
      ))}
    </div>
  );
}
