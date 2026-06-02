import { UsageModelBar } from "@/components/molecules/UsageModelBar";
import {
  byModel,
  cacheHitRate,
  costForDays,
  distinctSessions,
  fmtCost,
  fmtTokens,
  sumTotals,
  totalTokens,
  type DayModel,
} from "@/lib/usage";

export function UsageAccountCard({ email, days }: { email: string; days: DayModel[] }) {
  const totals = sumTotals(days);
  const grand = totalTokens(totals);
  const cost = costForDays(days);
  const sessions = distinctSessions(days);
  const hit = cacheHitRate(totals);
  const models = byModel(days).sort((a, b) => totalTokens(b.totals) - totalTokens(a.totals));

  return (
    <div className="rounded border border-border bg-muted/10 px-3 py-2.5">
      <div className="flex items-baseline gap-2">
        <span className="truncate font-mono text-[11px] text-foreground">{email}</span>
        <span className="ml-auto font-mono text-[11px] tabular-nums text-foreground/80">
          {fmtCost(cost.total)}
          {cost.hasUnpriced && <span className="text-muted-foreground/40"> +?</span>}
          <span className="text-muted-foreground/40"> est.</span>
        </span>
      </div>

      <div className="mt-2.5 flex flex-col gap-2">
        {models.map((m) => (
          <UsageModelBar key={m.model} model={m.model} totals={m.totals} accountTokens={grand} />
        ))}
      </div>

      <div className="mt-2.5 flex items-center gap-3 font-mono text-[9px] text-muted-foreground/50">
        <span>{fmtTokens(grand)} tokens</span>
        <span>{sessions} sessions</span>
        <span>{totals.messages} messages</span>
        <span className="ml-auto text-emerald-400/70">{hit.toFixed(0)}% cache</span>
      </div>
    </div>
  );
}
