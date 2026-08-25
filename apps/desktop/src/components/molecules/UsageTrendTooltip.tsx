import { fmtCost, fmtTokens, totalTokens, type DayTrend } from "@/lib/usage";
import { costFor, modelLabel } from "@/lib/modelPricing";

export function UsageTrendTooltip({ day }: { day: DayTrend }) {
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border bg-popover p-2 font-mono text-micro text-popover-foreground shadow-[var(--elevation-2)]">
      <span className="font-semibold">{day.date}</span>
      {day.models.map((m) => (
        <div key={m.model} className="flex items-center justify-between gap-3">
          <span className="text-subtle-foreground">{modelLabel(m.model)}</span>
          <span className="tabular-nums">
            {fmtTokens(totalTokens(m.totals))} · {(() => {
              const c = costFor(m.model, m.totals);
              return c === null ? "—" : fmtCost(c);
            })()}
          </span>
        </div>
      ))}
      <span className="text-subtle-foreground">
        {day.sessionCount} session{day.sessionCount === 1 ? "" : "s"}
      </span>
    </div>
  );
}
