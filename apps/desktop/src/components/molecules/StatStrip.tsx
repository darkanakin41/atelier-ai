import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StatStripItem = { label: string; value: ReactNode; detail?: ReactNode };

type Props = {
  items: StatStripItem[];
  // Values shown from an earlier check, not a live answer.
  stale?: boolean;
  className?: string;
};

/** A row of label / value / detail cells in one bordered strip. */
export function StatStrip({ items, stale, className }: Props) {
  return (
    <dl
      className={cn(
        "grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border @min-[64rem]:grid-cols-4",
        className,
      )}
    >
      {items.map(({ label, value, detail }) => (
        <div key={label} className="flex min-w-0 flex-col gap-1 bg-card px-4 py-3">
          <dt className="font-mono text-micro tracking-[0.08em] text-subtle-foreground uppercase">{label}</dt>
          <dd className={cn("flex min-w-0 items-center gap-2 text-sm font-medium", stale && "text-muted-foreground")}>
            {value}
          </dd>
          {detail && <dd className="truncate text-xs text-subtle-foreground">{detail}</dd>}
        </div>
      ))}
    </dl>
  );
}
