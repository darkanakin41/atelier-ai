import { useEffect, useState } from "react";
import { readLocalUsage, computeUsageWarning, USAGE_WARNING_THRESHOLD_PCT, type UsageWarning } from "@/lib/usage";
import { readLocalRateLimits, tightestWindow, type RateLimitStatus } from "@/lib/rateLimits";

const NONE_WARNING: UsageWarning = { level: "none", percentOfPeak: 0, todayTokens: 0, peakTokens: 0 };

export type UsageIndicator =
  | { source: "quota"; level: "none" | "warning"; percent: number; resetsAt: string | null }
  | { source: "heuristic"; level: "none" | "warning"; percentOfPeak: number; todayTokens: number; peakTokens: number };

/** `null` when the endpoint gave us nothing usable — caller falls back to the heuristic. */
export function quotaIndicator(
  status: RateLimitStatus,
  thresholdPct: number = USAGE_WARNING_THRESHOLD_PCT,
): UsageIndicator | null {
  const w = tightestWindow(status);
  if (w === null || w.percent === null) return null;
  return {
    source: "quota",
    level: w.percent >= thresholdPct ? "warning" : "none",
    percent: w.percent,
    resetsAt: w.resetsAt,
  };
}

function heuristicIndicator(warning: UsageWarning): UsageIndicator {
  return {
    source: "heuristic",
    level: warning.level,
    percentOfPeak: warning.percentOfPeak,
    todayTokens: warning.todayTokens,
    peakTokens: warning.peakTokens,
  };
}

// Only the local machine's usage matters for a launch decision made on this
// machine — a remote host's usage/quota reflects a different machine's
// limits. Real quota data (when the OAuth usage endpoint is reachable) takes
// priority over the peak-day heuristic, which stays as a fallback for
// API-key-only setups or whenever the endpoint is unavailable.
export function useUsageWarning(): UsageIndicator {
  const [warning, setWarning] = useState<UsageWarning>(NONE_WARNING);
  const [quota, setQuota] = useState<RateLimitStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    readLocalUsage()
      .then((stats) => {
        if (!cancelled) setWarning(computeUsageWarning(stats.days, Date.now()));
      })
      .catch(() => {});
    readLocalRateLimits()
      .then((status) => {
        if (!cancelled) setQuota(status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const fromQuota = quota ? quotaIndicator(quota) : null;
  return fromQuota ?? heuristicIndicator(warning);
}
