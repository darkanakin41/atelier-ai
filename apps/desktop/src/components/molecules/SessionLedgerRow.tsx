import { useState } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import { fmtCost, fmtTokens, totalTokens, byModel, type SessionRow } from "@/lib/usage";
import { tierChartColor, modelLabel, costFor } from "@/lib/modelPricing";
import { IconButton } from "@/components/atoms/IconButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { BillingPlan } from "@/store/settings";

const LEDGER_COLUMN_COUNT = 9;

function dayBreakdownRows(row: SessionRow) {
  const dates = [...new Set(row.days.map((d) => d.date))].sort().reverse();
  return dates.map((date) => ({
    date,
    models: byModel(row.days.filter((d) => d.date === date)),
  }));
}

type Props = {
  row: SessionRow;
  shareOfCost: number;
  plan: BillingPlan;
  onOpenWorkspaceLabel?: (label: string) => void;
};

export function SessionLedgerRow({ row, shareOfCost, plan, onOpenWorkspaceLabel }: Props) {
  const [expanded, setExpanded] = useState(false);
  const isHostDefault = row.accountLabelSource === "machine";
  const canOpenWorkspace = onOpenWorkspaceLabel !== undefined && row.workspaceLabel !== "Unattributed";

  return (
    <>
      <tr
        className="cursor-pointer border-b border-border/50 leading-tight hover:bg-muted/20"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <td className="px-1 py-1.5">
          <ChevronRight className={`size-3 text-subtle-foreground transition-transform ${expanded ? "rotate-90" : ""}`} aria-hidden="true" />
        </td>
        <td className="px-2 py-1.5 font-mono text-xs text-foreground">
          <span className="flex items-center gap-1">
            {row.workspaceLabel}
            {canOpenWorkspace && (
              <IconButton
                icon={ExternalLink}
                size="xs"
                label={`Open workspace ${row.workspaceLabel}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenWorkspaceLabel(row.workspaceLabel);
                }}
              />
            )}
          </span>
        </td>
        <td className="px-2 py-1.5 font-mono text-xs text-foreground">
          {row.accountLabel}
          {isHostDefault && <span className="text-subtle-foreground"> (host default)</span>}
        </td>
        <td className="px-2 py-1.5 font-mono text-xs text-foreground">{row.machineLabel}</td>
        <td className="px-2 py-1.5">
          <div className="flex flex-wrap gap-1">
            {row.models.map((m) => (
              <span
                key={m}
                className="rounded-md px-1.5 py-0.5 font-mono text-xs"
                style={{ backgroundColor: `color-mix(in srgb, ${tierChartColor(m)} 12%, transparent)`, color: tierChartColor(m) }}
              >
                {modelLabel(m)}
              </span>
            ))}
          </div>
        </td>
        <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
          {fmtTokens(totalTokens(row.totals))}
          {row.subagentCount > 0 && (
            <div className="text-subtle-foreground">
              incl. {row.subagentCount} subagent{row.subagentCount > 1 ? "s" : ""} · {fmtTokens(row.subagentTokens)}
            </div>
          )}
        </td>
        <td className="relative px-2 py-1.5 text-right font-mono text-xs tabular-nums text-foreground">
          <span
            aria-hidden="true"
            data-testid="cost-share-bar"
            className="absolute inset-y-0 right-0 rounded-sm"
            style={{
              width: `${Math.max(0, Math.min(1, shareOfCost)) * 100}%`,
              backgroundColor: "color-mix(in srgb, var(--primary) 18%, transparent)",
            }}
          />
          {row.cost.hasUnpriced ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="relative text-subtle-foreground underline decoration-dotted">unpriced model</span>
              </TooltipTrigger>
              <TooltipContent>Unpriced: {row.cost.unpricedModels.join(", ")}</TooltipContent>
            </Tooltip>
          ) : (
            <span className="relative">{fmtCost(row.cost.total)}</span>
          )}
          {plan === "subscription" && !row.cost.hasUnpriced && (
            <div className="relative font-mono text-xs text-subtle-foreground">API value</div>
          )}
        </td>
        <td className="px-2 py-1.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
          {row.totals.messages}
        </td>
        <td className="px-2 py-1.5 font-mono text-xs text-subtle-foreground">{row.lastActive}</td>
      </tr>
      {expanded && (
        <tr className="border-b border-border/50 bg-muted/10">
          <td colSpan={LEDGER_COLUMN_COUNT} className="px-4 py-2">
            <div className="flex flex-col gap-1.5">
              {dayBreakdownRows(row).map(({ date, models }) => (
                <div key={date} className="flex items-center gap-3 font-mono text-xs">
                  <span className="w-24 shrink-0 text-subtle-foreground">{date}</span>
                  <div className="flex flex-1 flex-wrap gap-2">
                    {models.map((m) => {
                      const cost = costFor(m.model, m.totals);
                      return (
                        <span key={m.model} className="text-muted-foreground">
                          {modelLabel(m.model)}: {fmtTokens(totalTokens(m.totals))}
                          {cost !== null ? ` (${fmtCost(cost)})` : " (unpriced)"}
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
