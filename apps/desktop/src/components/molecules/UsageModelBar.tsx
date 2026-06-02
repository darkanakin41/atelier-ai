import { costFor, modelColor, modelLabel } from "@/lib/modelPricing";
import { fmtCost, fmtTokens, totalTokens, type UsageTotals } from "@/lib/usage";

export function UsageModelBar({
  model,
  totals,
  accountTokens,
}: {
  model: string;
  totals: UsageTotals;
  accountTokens: number;
}) {
  const tokens = totalTokens(totals);
  const pct = accountTokens > 0 ? (tokens / accountTokens) * 100 : 0;
  const cost = costFor(model, totals);
  const color = modelColor(model);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between font-mono text-[9px]">
        <span className="truncate text-foreground/80">{modelLabel(model)}</span>
        <span className="flex gap-2 tabular-nums text-muted-foreground/60">
          <span>{fmtTokens(tokens)}</span>
          <span className="w-12 text-right text-muted-foreground/50">{cost === null ? "—" : fmtCost(cost)}</span>
          <span className="w-8 text-right">{pct.toFixed(0)}%</span>
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white/[0.04]">
        <div
          className="h-full rounded-full transition-all duration-700 ease-out"
          style={{
            width: `${pct}%`,
            background: `linear-gradient(90deg, ${color} 0%, ${color}aa 100%)`,
            boxShadow: `0 0 8px ${color}40`,
          }}
        />
      </div>
    </div>
  );
}
