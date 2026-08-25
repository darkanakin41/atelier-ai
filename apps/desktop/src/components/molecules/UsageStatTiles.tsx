import { StatCard } from "@/components/molecules/StatCard";
import { QuotaMeter } from "@/components/atoms/QuotaMeter";
import { fmtCost, fmtTokens, type PeriodDelta } from "@/lib/usage";
import type { BillingPlan } from "@/store/settings";

export type QuotaTileData = { percent: number; windowLabel: string; resetsText: string | null };

export type UsageStatTilesProps = {
  plan: BillingPlan;
  spend: PeriodDelta;
  tokens: PeriodDelta;
  cacheHitRatePct: number;
  quota: QuotaTileData | null;
  activeSessions: number;
  workingSessions: number;
  blockedSessions: number;
};

function deltaLine(pctChange: number | null) {
  if (pctChange === null) return null;
  const up = pctChange >= 0;
  const arrow = up ? "▲" : "▼";
  const color = up ? "var(--flame)" : "var(--pulse)";
  return (
    <span className="font-mono text-micro" style={{ color }}>
      {arrow} {Math.abs(Math.round(pctChange))}% vs previous period
    </span>
  );
}

/** The Usage view's header strip — four at-a-glance stat tiles above the ledger. */
export function UsageStatTiles({
  plan,
  spend,
  tokens,
  cacheHitRatePct,
  quota,
  activeSessions,
  workingSessions,
  blockedSessions,
}: UsageStatTilesProps) {
  const spendTile = (
    <StatCard
      key="spend"
      label={plan === "subscription" ? "Equivalent API value" : "Spend"}
      value={fmtCost(spend.current)}
      footer={deltaLine(spend.pctChange)}
    />
  );

  const tokensTile = (
    <StatCard
      key="tokens"
      label="Tokens"
      value={fmtTokens(tokens.current)}
      footer={
        <div className="flex flex-col gap-1">
          {deltaLine(tokens.pctChange)}
          <span className="font-mono text-micro text-subtle-foreground">{Math.round(cacheHitRatePct)}% cache hits</span>
        </div>
      }
    />
  );

  const quotaTile = (
    <StatCard
      key="quota"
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
  );

  const sessionsTile = (
    <StatCard
      key="sessions"
      label="Active sessions"
      value={String(activeSessions)}
      footer={
        <span className="font-mono text-micro text-subtle-foreground">
          {workingSessions} working · {blockedSessions} blocked
        </span>
      }
    />
  );

  // A subscription's dollar figures are fictional (#357) — quota leads, USD
  // is demoted to a secondary "equivalent API value" tile instead of "Spend".
  const tiles = plan === "subscription" ? [quotaTile, spendTile, tokensTile, sessionsTile] : [spendTile, tokensTile, quotaTile, sessionsTile];

  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles}</div>;
}
