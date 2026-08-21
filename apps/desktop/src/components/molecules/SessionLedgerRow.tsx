import { fmtCost, fmtTokens, totalTokens, type SessionRow } from "@/lib/usage";
import { modelColor, modelLabel } from "@/lib/modelPricing";

export function SessionLedgerRow({ row }: { row: SessionRow }) {
  return (
    <tr className="border-b border-border/50">
      <td className="px-2 py-1.5 font-mono text-[11px] text-foreground">{row.workspaceLabel}</td>
      <td className="px-2 py-1.5 font-mono text-[11px] text-foreground">{row.accountLabel}</td>
      <td className="px-2 py-1.5">
        <div className="flex flex-wrap gap-1">
          {row.models.map((m) => (
            <span
              key={m}
              className="rounded px-1.5 py-0.5 font-mono text-[9px]"
              style={{ backgroundColor: `${modelColor(m)}20`, color: modelColor(m) }}
            >
              {modelLabel(m)}
            </span>
          ))}
        </div>
      </td>
      <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-foreground">
        {fmtTokens(totalTokens(row.totals))}
      </td>
      <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-foreground">
        {row.cost.hasUnpriced ? (
          <span className="text-subtle-foreground">no pricing</span>
        ) : (
          fmtCost(row.cost.total)
        )}
      </td>
      <td className="px-2 py-1.5 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
        {row.totals.messages}
      </td>
      <td className="px-2 py-1.5 font-mono text-[10px] text-subtle-foreground">{row.lastActive}</td>
    </tr>
  );
}
