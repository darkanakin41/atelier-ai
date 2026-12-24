import { StatCard } from "@/components/molecules/StatCard";
import { QuotaMeter } from "@/components/atoms/QuotaMeter";
import { blockedSessionLabel } from "@/lib/blockedSessionLabel";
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
  // Machines whose fetch failed — every aggregate on these tiles excludes
  // them, so each tile says so instead of silently under-reporting.
  partialLabels?: string[];
};

function partialNote(labels: string[]) {
  if (labels.length === 0) return null;
  return (
    <span className="font-mono text-xs text-signal-amber">
      Partial · excludes {labels.join(", ")}
    </span>
  );
}

function deltaLine(pctChange: number | null) {
  if (pctChange === null) return null;
  const up = pctChange >= 0;
  const arrow = up ? "▲" : "▼";
  const color = up ? "var(--flame)" : "var(--pulse)";
  return (
    <span className="font-mono text-xs" style={{ color }}>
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
  partialLabels = [],
}: UsageStatTilesProps) {
  const spendTile = (
    <StatCard
      key="spend"
      label={plan === "subscription" ? "Equivalent API value" : "Spend"}
      value={fmtCost(spend.current)}
      footer={
        <div className="flex flex-col gap-1">
          {deltaLine(spend.pctChange)}
          {partialNote(partialLabels)}
        </div>
      }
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
          <span className="font-mono text-xs text-subtle-foreground">{Math.round(cacheHitRatePct)}% cache hits</span>
          {partialNote(partialLabels)}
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
            <span className="font-mono text-xs text-subtle-foreground">
              {quota.windowLabel}
              {quota.resetsText ? ` · resets ${quota.resetsText}` : ""}
            </span>
            {partialNote(partialLabels)}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="font-mono text-xs text-subtle-foreground">No quota data</span>
            {partialNote(partialLabels)}
          </div>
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
        <div className="flex flex-col gap-1">
          <span className="font-mono text-xs text-subtle-foreground">
            {workingSessions} working · {blockedSessionLabel(blockedSessions)}
          </span>
          {partialNote(partialLabels)}
        </div>
      }
    />
  );

  // A subscription's dollar figures are fictional (#357) — quota leads, USD
  // is demoted to a secondary "equivalent API value" tile instead of "Spend".
  const tiles = plan === "subscription" ? [quotaTile, spendTile, tokensTile, sessionsTile] : [spendTile, tokensTile, quotaTile, sessionsTile];

  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles}</div>;
}
