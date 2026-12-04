import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { fmtCost } from "@/lib/usage";

type BudgetStatus = { label: string; tone: ChipTone; color: string };

function budgetStatus(pct: number): BudgetStatus {
  if (pct >= 100) return { label: "Over budget", tone: "danger", color: "var(--destructive)" };
  if (pct >= 70) return { label: "Approaching", tone: "warning", color: "var(--signal-amber)" };
  return { label: "On track", tone: "success", color: "var(--pulse)" };
}

/** This month's estimated spend against the user's monthly USD budget. */
export function BudgetMeter({ spent, budget }: { spent: number; budget: number }) {
  if (budget <= 0) return null;

  const pct = (spent / budget) * 100;
  const status = budgetStatus(pct);
  const filled = Math.max(0, Math.min(100, pct));

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/50 bg-card/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs tracking-[0.1em] text-muted-foreground uppercase">Monthly budget</span>
        <Chip tone={status.tone}>{status.label}</Chip>
      </div>

      <div className="flex items-baseline justify-between gap-2">
        <span className="font-mono text-xl font-semibold tabular-nums text-foreground">
          {fmtCost(spent)} of {fmtCost(budget)}
        </span>
        <span className="font-mono text-sm tabular-nums text-muted-foreground">{Math.round(pct)}%</span>
      </div>

      <div
        role="progressbar"
        aria-label="Monthly usage budget"
        aria-valuenow={Math.round(filled)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1 w-full overflow-hidden rounded-full bg-border/50"
      >
        <div className="h-full rounded-full" style={{ width: `${filled}%`, backgroundColor: status.color }} />
      </div>

      <div className="flex items-center justify-between gap-2 font-mono text-xs text-subtle-foreground">
        <span>Resets on the 1st</span>
        {pct >= 100 && <span className="text-destructive">Over by {fmtCost(spent - budget)}</span>}
      </div>
    </div>
  );
}
