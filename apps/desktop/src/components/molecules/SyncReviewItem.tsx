import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  // The exact command, or for a disabled item why Atelier can't do it.
  detail: ReactNode;
  monospace?: boolean;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
};

/** One item of the sync review, ticked to run. */
export function SyncReviewItem({ title, detail, monospace = true, checked, disabled, onCheckedChange }: Props) {
  const id = useId();
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border border-border px-4 py-3",
        disabled && "border-dashed text-muted-foreground",
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={title}
        onChange={(e) => onCheckedChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-primary"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className="text-sm font-medium">
          {title}
        </label>
        <div className={cn("text-xs break-words text-muted-foreground", monospace && "font-mono")}>{detail}</div>
      </div>
    </div>
  );
}
