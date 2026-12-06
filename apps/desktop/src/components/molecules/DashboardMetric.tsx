import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { TruncatedText } from "@/components/atoms/TruncatedText";

export type DashboardMetricTone = "default" | "amber";

type Props = {
  label: string;
  value: number | string;
  meta?: string;
  tone?: DashboardMetricTone;
  icon?: LucideIcon;
  // Makes the tile a navigation affordance (Needs you → queue, Projects →
  // project list, Workspaces/Running → sidebar).
  onClick?: () => void;
};

/** A single tile in the Dashboard's top system strip. */
export function DashboardMetric({ label, value, meta, tone = "default", icon: Icon, onClick }: Props) {
  const content = (
    <>
      <span className="flex items-center gap-1.5 font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">
        {Icon && <Icon aria-hidden="true" className="size-3.5 shrink-0" />}
        <TruncatedText value={label} />
      </span>
      <span
        className={cn(
          "font-mono text-xl font-semibold tabular-nums",
          tone === "amber" ? "text-signal-amber" : "text-foreground",
        )}
      >
        {value}
      </span>
      {meta && <TruncatedText value={meta} className="font-mono text-xs text-subtle-foreground" />}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        data-testid="dashboard-metric"
        data-tone={tone}
        className="flex min-w-0 flex-col gap-1 rounded-lg border border-border/50 bg-card/40 p-3 text-left transition-colors hover:bg-surface-1 focus-ring"
      >
        {content}
      </button>
    );
  }

  return (
    <div
      data-testid="dashboard-metric"
      data-tone={tone}
      className="flex min-w-0 flex-col gap-1 rounded-lg border border-border/50 bg-card/40 p-3"
    >
      {content}
    </div>
  );
}
