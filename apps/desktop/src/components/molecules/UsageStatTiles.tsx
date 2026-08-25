import { StatCard } from "@/components/molecules/StatCard";
import { QuotaMeter } from "@/components/atoms/QuotaMeter";
import { fmtCost, fmtTokens } from "@/lib/usage";

export type QuotaTileData = { percent: number; windowLabel: string; resetsText: string | null };

export type UsageStatTilesProps = {
  spendToday: number;
  spendPctChange: number | null;
  tokensToday: number;
  cacheHitRatePct: number;
  quota: QuotaTileData | null;
  activeSessions: number;
  workingSessions: number;
  blockedSessions: number;
};

function spendComparisonLine(pctChange: number | null) {
  if (pctChange === null) return null;
  const up = pctChange >= 0;
  const arrow = up ? "▲" : "▼";
  const color = up ? "var(--flame)" : "var(--pulse)";
  return (
    <span className="font-mono text-micro" style={{ color }}>
      {arrow} {Math.abs(Math.round(pctChange))}% vs your 7-day average
    </span>
  );
}

/** The Usage view's header strip — four at-a-glance stat tiles above the ledger. */
export function UsageStatTiles({
  spendToday,
  spendPctChange,
  tokensToday,
  cacheHitRatePct,
  quota,
  activeSessions,
  workingSessions,
  blockedSessions,
}: UsageStatTilesProps) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Spend today" value={fmtCost(spendToday)} footer={spendComparisonLine(spendPctChange)} />
      <StatCard
        label="Tokens today"
        value={fmtTokens(tokensToday)}
        footer={<span className="font-mono text-micro text-subtle-foreground">{Math.round(cacheHitRatePct)}% cache hits</span>}
      />
      <StatCard
        label="Quota"
        value={quota ? `${Math.round(quota.percent)}%` : "—"}
        footer={
          quota ? (
            <div className="flex flex-col gap-1">
              <QuotaMeter percent={quota.percent} />
              <span className="font-mono text-micro text-subtle-foreground">
                {quota.windowLabel}
                {quota.resetsText ? ` · resets ${quota.resetsText}` : ""}
              </span>
            </div>
          ) : (
            <span className="font-mono text-micro text-subtle-foreground">No quota data</span>
          )
        }
      />
      <StatCard
        label="Active sessions"
        value={String(activeSessions)}
        footer={
          <span className="font-mono text-micro text-subtle-foreground">
            {workingSessions} working · {blockedSessions} blocked
          </span>
        }
      />
    </div>
  );
}
