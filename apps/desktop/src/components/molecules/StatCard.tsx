import type { ReactNode } from "react";

export type StatCardProps = {
  label: string;
  value: string;
  valueColor?: string;
  footer?: ReactNode;
};

/** A single stat tile: an eyebrow label, a big mono number, and an optional footer slot for a comparison line or meter. */
export function StatCard({ label, value, valueColor, footer }: StatCardProps) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border/50 bg-card/40 p-3">
      <span className="font-mono text-micro tracking-[0.1em] text-muted-foreground uppercase">{label}</span>
      <span
        className="font-mono text-xl font-semibold tabular-nums text-foreground"
        style={valueColor ? { color: valueColor } : undefined}
      >
        {value}
      </span>
      {footer}
    </div>
  );
}
