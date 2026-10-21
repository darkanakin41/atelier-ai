import { invoke } from "@tauri-apps/api/core";
import { withTimeout } from "@/lib/withTimeout";

export type RateLimitWindow = {
  percent: number | null;
  resetsAt: string | null;
};

// Four levels (#362) rather than a single 80% cliff: "ok" and "approaching"
// give an early amber signal well before the limit bites, "exhausted" is the
// hard-stop crimson state (95%+, or an explicit 429), and "recovering" is
// the same hard-stop condition once there's a known reset time to count
// down to — shown instead of a bare "exhausted" repeated for the whole
// cooldown window.
export type RateLimitLevel = "ok" | "approaching" | "exhausted" | "recovering";

// Single source of truth for level→visual-severity, shared by every place
// that renders a rate-limit level as a colored chip/pill (MachineRateLimitBadge,
// UsageWarningBadge) — see CLAUDE.md's "extract duplication immediately" rule.
export const RATE_LIMIT_TONE: Record<RateLimitLevel, "muted" | "warning" | "danger"> = {
  ok: "muted",
  approaching: "warning",
  exhausted: "danger",
  recovering: "danger",
};

export const RATE_LIMIT_APPROACHING_PCT = 70;
export const RATE_LIMIT_EXHAUSTED_PCT = 95;

/** Epoch ms for a `resetsAt` string in either accepted format (see `formatResetsAt`), or null if unparseable. */
function parseResetsAtMs(resetsAt: string): number | null {
  const ms = /^\d+$/.test(resetsAt) ? Number(resetsAt) * 1000 : new Date(resetsAt).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Resolves a single window's severity level. `had429` marks a window that
 * has actually returned a 429 recently — the OAuth usage endpoint doesn't
 * expose this itself, so it's plumbed in by the caller (e.g. from an error
 * observed on the last launch attempt) rather than inferred here.
 */
export function rateLimitLevel(window: RateLimitWindow | null, now: number = Date.now(), had429 = false): RateLimitLevel | null {
  if (window === null || window.percent === null) return null;
  const pct = window.percent;
  if (pct >= RATE_LIMIT_EXHAUSTED_PCT || had429) {
    const resetMs = window.resetsAt ? parseResetsAtMs(window.resetsAt) : null;
    return resetMs !== null && resetMs > now ? "recovering" : "exhausted";
  }
  if (pct >= RATE_LIMIT_APPROACHING_PCT) return "approaching";
  return "ok";
}

/** Millis remaining until `resetsAt`, floored at 0, or null if there's nothing to count down to. */
export function msUntilReset(resetsAt: string | null, now: number = Date.now()): number | null {
  if (resetsAt === null) return null;
  const resetMs = parseResetsAtMs(resetsAt);
  if (resetMs === null) return null;
  return Math.max(0, resetMs - now);
}

/** "2h 14m" / "45m" countdown string for a recovering window, or null once there's nothing left to count. */
export function formatCountdown(resetsAt: string | null, now: number = Date.now()): string | null {
  const remaining = msUntilReset(resetsAt, now);
  if (remaining === null) return null;
  const totalMinutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export type RateLimitStatus =
  | { status: "available"; fiveHour: RateLimitWindow | null; sevenDay: RateLimitWindow | null }
  | { status: "unavailable"; reason: string };

// configDir: a ClaudeProfile's CLAUDE_CONFIG_DIR, whose login the quota belongs to; omitted = the host default.
export function readLocalRateLimits(configDir?: string): Promise<RateLimitStatus> {
  return invoke<RateLimitStatus>("read_local_rate_limits", { configDir: configDir ?? null });
}

export function readRemoteRateLimits(host: string, configDir?: string): Promise<RateLimitStatus> {
  return invoke<RateLimitStatus>("read_remote_rate_limits", { host, configDir: configDir ?? null });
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

export type QuotaSummary = { percent: number; windowLabel: string; resetsAt: string | null; level: RateLimitLevel };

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
    level: rateLimitLevel(best) ?? "ok",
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
