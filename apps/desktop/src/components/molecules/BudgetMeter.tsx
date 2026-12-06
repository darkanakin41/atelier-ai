import { useState } from "react";
import { Chip, type ChipTone } from "@/components/atoms/Chip";
import { budgetProjection, fmtCost } from "@/lib/usage";

type BudgetStatus = { label: string; tone: ChipTone; color: string };

function budgetStatus(pct: number): BudgetStatus {
  if (pct >= 100) return { label: "Over budget", tone: "danger", color: "var(--destructive)" };
  if (pct >= 70) return { label: "Approaching", tone: "warning", color: "var(--signal-amber)" };
  return { label: `${Math.round(pct)}% used`, tone: "success", color: "var(--pulse)" };
}

// A bare "on track" hides whether the month is simply young. Compare
// month-to-date spend against where an even pace would be today.
function paceWord(pct: number, expectedPct: number): string {
  const delta = pct - expectedPct;
  if (delta > 8) return "ahead of pace";
  if (delta < -8) return "under pace";
  return "on pace";
}

/** This month's estimated spend against the user's monthly USD budget. */
export function BudgetMeter({ spent, budget, now }: { spent: number; budget: number; now?: number }) {
  const [mountedAt] = useState(() => Date.now());
  if (budget <= 0) return null;

  const { pct, projected, expectedPct } = budgetProjection(spent, budget, now ?? mountedAt);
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

      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 font-mono text-xs text-subtle-foreground">
        <span>
          Projected {fmtCost(projected)} · {paceWord(pct, expectedPct)}
        </span>
        <span>
          {pct >= 100 ? `Over by ${fmtCost(spent - budget)}` : "Resets on the 1st"}
        </span>
      </div>
    </div>
  );
}
