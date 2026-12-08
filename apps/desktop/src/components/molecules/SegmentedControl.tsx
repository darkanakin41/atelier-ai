import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Props<T extends string> = {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  labels?: Partial<Record<T, string>>;
  disabledOptions?: readonly T[];
  disabledReason?: string;
  ariaLabel?: string;
};

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  labels,
  disabledOptions,
  disabledReason,
  ariaLabel,
}: Props<T>) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex items-center gap-0.5 rounded-sm border border-border/60 bg-card/60 p-0.5">
      {options.map((option) => {
        const isDisabled = disabledOptions?.includes(option) ?? false;
        const button = (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            aria-disabled={isDisabled}
            onClick={() => { if (!isDisabled) onChange(option); }}
            className={cn(
              "relative min-h-6 rounded-sm px-2 py-0.5 font-mono text-xs uppercase tracking-[0.1em] transition-colors",
              "after:absolute after:content-[''] after:-inset-x-0.5 after:-inset-y-1",
              isDisabled
                ? "cursor-not-allowed text-subtle-foreground/50"
                : value === option
                  ? "bg-muted text-foreground"
                  : "text-subtle-foreground hover:text-muted-foreground",
            )}
          >
            {labels?.[option] ?? option}
          </button>
        );
        return isDisabled && disabledReason ? (
          <Tooltip key={option}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent>{disabledReason}</TooltipContent>
          </Tooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}
