import { invoke } from "@tauri-apps/api/core";
import { withTimeout } from "@/lib/withTimeout";

export type RateLimitWindow = {
  percent: number | null;
  resetsAt: string | null;
};

export type RateLimitStatus =
  | { status: "available"; fiveHour: RateLimitWindow | null; sevenDay: RateLimitWindow | null }
  | { status: "unavailable"; reason: string };

export function readLocalRateLimits(): Promise<RateLimitStatus> {
  return invoke<RateLimitStatus>("read_local_rate_limits");
}

export function readRemoteRateLimits(host: string): Promise<RateLimitStatus> {
  return invoke<RateLimitStatus>("read_remote_rate_limits", { host });
}

/**
 * Resolves a rate-limit fetch to a `RateLimitStatus`, mapping a timeout (or
 * any other rejection) to `unavailable` instead of propagating — a stalled
 * OAuth endpoint should never surface as an unhandled rejection to the
 * caller. Split out from the UI layer so the mapping itself (as opposed to
 * `withTimeout`'s own race/timer mechanics, tested separately) is directly
 * unit-testable without needing to observe it through a component render.
 */
export async function resolveRateLimit(rateLimit: Promise<RateLimitStatus>, timeoutMs: number): Promise<RateLimitStatus> {
  try {
    return await withTimeout(rateLimit, timeoutMs);
  } catch {
    return { status: "unavailable", reason: "timed out" };
  }
}

/**
 * The window closest to being exhausted, since that's the one that would
 * actually block further usage first. Windows with no `percent` (the server
 * omitted or didn't activate that window) are ignored rather than treated as 0.
 */
export function tightestWindow(status: RateLimitStatus): RateLimitWindow | null {
  if (status.status !== "available") return null;
  const windows = [status.fiveHour, status.sevenDay].filter(
    (w): w is RateLimitWindow => w != null && w.percent !== null,
  );
  if (windows.length === 0) return null;
  return windows.reduce((tightest, w) => ((w.percent ?? 0) > (tightest.percent ?? 0) ? w : tightest));
}

export type LabeledRateLimitWindow = RateLimitWindow & { window: "5h" | "7d" };

/**
 * Same "which window is closest to exhausted" logic as `tightestWindow`, but
 * tags the winner with which window it was — needed by the Usage view's
 * single quota tile (`5h window · resets …`) once callers stop rendering a
 * separate badge per window. Kept as its own function rather than having
 * `tightestWindow` delegate to it: that test suite asserts `toBe` reference
 * equality against the original window object, which a labeled copy would break.
 */
export function tightestWindowLabeled(status: RateLimitStatus): LabeledRateLimitWindow | null {
  if (status.status !== "available") return null;
  const candidates: LabeledRateLimitWindow[] = [];
  if (status.fiveHour && status.fiveHour.percent !== null) candidates.push({ ...status.fiveHour, window: "5h" });
  if (status.sevenDay && status.sevenDay.percent !== null) candidates.push({ ...status.sevenDay, window: "7d" });
  if (candidates.length === 0) return null;
  return candidates.reduce((tightest, w) => ((w.percent ?? 0) > (tightest.percent ?? 0) ? w : tightest));
}

export type QuotaSummary = { percent: number; windowLabel: string; resetsAt: string | null };

// Picks the single most-urgent quota window across every machine, for the
// Usage view's one quota tile — the same "worst case wins" idea as
// `tightestWindowLabeled`, one level up.
export function tightestQuotaAcross(statuses: RateLimitStatus[]): QuotaSummary | null {
  let best: LabeledRateLimitWindow | null = null;
  for (const status of statuses) {
    const w = tightestWindowLabeled(status);
    if (!w) continue;
    if (!best || (w.percent ?? 0) > (best.percent ?? 0)) best = w;
  }
  if (!best) return null;
  return {
    percent: best.percent ?? 0,
    windowLabel: best.window === "5h" ? "5h window" : "7d window",
    resetsAt: best.resetsAt,
  };
}

/** True when `status` actually has a renderable quota window — the single source of truth shared by the badge and its callers. */
export function hasRenderableQuota(status: RateLimitStatus | null): boolean {
  return status !== null && tightestWindow(status) !== null;
}

/**
 * `resets_at` arrives either as an ISO date string or as a decimal Unix-epoch
 * **seconds** string (the OAuth endpoint has been observed to send bare
 * numbers, which the Rust side normalizes to a string). `new Date("1785000000")`
 * is `Invalid Date`, so an all-digit string is parsed as epoch seconds here —
 * the only numeric format ever observed from this endpoint; there's no
 * reliable way to tell an epoch-milliseconds string apart from a much-larger
 * epoch-seconds one, so we don't guess at a format that hasn't occurred.
 */
export function formatResetsAt(resetsAt: string | null): string | null {
  if (resetsAt === null) return null;
  if (/^\d+$/.test(resetsAt)) {
    return new Date(Number(resetsAt) * 1000).toLocaleString();
  }
  return new Date(resetsAt).toLocaleString();
}
