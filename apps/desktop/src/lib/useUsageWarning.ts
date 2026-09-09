import { useCallback, useEffect, useRef, useState } from "react";
import { readLocalUsage, readRemoteUsage, computeUsageWarning, type UsageWarning } from "@/lib/usage";
import {
  readLocalRateLimits,
  readRemoteRateLimits,
  resolveRateLimit,
  tightestWindowLabeled,
  rateLimitLevel,
  type RateLimitStatus,
  type RateLimitLevel,
} from "@/lib/rateLimits";
import tauriTransport from "@/lib/SessionManager";
import { useWindowFocusChanged } from "@/lib/useWindowFocusChanged";
import { useActiveWorkspace } from "@/store/workspaces";

const NONE_WARNING: UsageWarning = { level: "ok", percentOfPeak: 0, todayTokens: 0, peakTokens: 0 };

// Real quota can shift the moment a session exits or the window regains focus —
// re-check often enough that the warning doesn't go stale mid-session. The
// heuristic only moves once a day's worth of tokens land, so a slower poll
// (with a PTY-exit nudge) is enough to keep it fresh.
const RATE_LIMIT_POLL_MS = 60_000;
const USAGE_POLL_MS = 5 * 60_000;
// Bounds how long the UI waits on a stalled `read_local_rate_limits` call
// before falling back to "unavailable" — with three independent triggers
// (interval, focus, PTY exit) an un-timed call could otherwise leave a stale
// pending state on screen indefinitely.
const QUOTA_TIMEOUT_MS = 15_000;

// #362 — four levels rather than a binary none/warning: "ok"/"approaching"
// carry an early amber signal, "exhausted"/"recovering" are the two crimson
// hard-stop states (the latter once there's a known reset time to count
// down to). The heuristic fallback has no real reset time, so it can never
// report "recovering".
export type UsageIndicator =
  | { source: "quota"; level: RateLimitLevel; percent: number; resetsAt: string | null; window: "5h" | "7d"; machine: string }
  | {
      source: "heuristic";
      level: Exclude<RateLimitLevel, "recovering">;
      percentOfPeak: number;
      todayTokens: number;
      peakTokens: number;
      machine: string;
    };

/** `null` when the endpoint gave us nothing usable — caller falls back to the heuristic. */
export function quotaIndicator(status: RateLimitStatus, machine: string = "local"): UsageIndicator | null {
  const w = tightestWindowLabeled(status);
  if (w === null) return null;
  return {
    source: "quota",
    level: rateLimitLevel(w) ?? "ok",
    percent: w.percent ?? 0,
    resetsAt: w.resetsAt,
    window: w.window,
    machine,
  };
}

function heuristicIndicator(warning: UsageWarning, machine: string): UsageIndicator {
  return {
    source: "heuristic",
    level: warning.level,
    percentOfPeak: warning.percentOfPeak,
    todayTokens: warning.todayTokens,
    peakTokens: warning.peakTokens,
    machine,
  };
}

// Resolves against whichever machine the currently focused/active pane's
// session runs on — local, or its SSH host — since that's the quota that
// actually gates what the user can do next in that pane. No active
// workspace (e.g. the dashboard) falls back to the local machine, matching
// pre-#463 behavior. Real quota data (when the OAuth usage endpoint is
// reachable) takes priority over the peak-day heuristic, which stays as a
// fallback for API-key-only setups or whenever the endpoint is unavailable.
//
// `enabled` (default true, matching every pre-existing caller) gates the
// fetch/poll-interval/focus-listener effect: false skips IPC calls and timer
// setup entirely rather than just discarding the result, so a caller that
// only sometimes wants this (e.g. ChatStatusStrip's badge, only relevant
// while the Chat tab is open) doesn't pay for N panes' worth of polling and
// listeners regardless of whether any of them show the badge — reported
// live 2026-09-09 for SessionPane specifically.
export function useUsageWarning(enabled = true): UsageIndicator {
  const remoteHost = useActiveWorkspace()?.remoteHost;
  const machine = remoteHost ?? "local";
  const [warning, setWarning] = useState<UsageWarning>(NONE_WARNING);
  const [quota, setQuota] = useState<RateLimitStatus | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Sequence numbers guard against out-of-order writes: three independent
  // triggers (interval, focus, PTY exit) mean calls can overlap, and a slower
  // earlier call resolving after a faster later one must not overwrite it
  // with stale data.
  const usageSeqRef = useRef(0);
  const quotaSeqRef = useRef(0);

  const refreshUsage = useCallback(() => {
    const mine = ++usageSeqRef.current;
    (remoteHost ? readRemoteUsage(remoteHost) : readLocalUsage())
      .then((stats) => {
        if (mountedRef.current && mine === usageSeqRef.current) setWarning(computeUsageWarning(stats.days, Date.now()));
      })
      .catch(() => {});
  }, [remoteHost]);

  const refreshQuota = useCallback(() => {
    const mine = ++quotaSeqRef.current;
    resolveRateLimit(remoteHost ? readRemoteRateLimits(remoteHost) : readLocalRateLimits(), QUOTA_TIMEOUT_MS)
      .then((status) => {
        if (mountedRef.current && mine === quotaSeqRef.current) setQuota(status);
      })
      .catch(() => {});
  }, [remoteHost]);

  useEffect(() => {
    if (!enabled) return;
    refreshUsage();
    refreshQuota();

    const usageInterval = setInterval(refreshUsage, USAGE_POLL_MS);
    const quotaInterval = setInterval(refreshQuota, RATE_LIMIT_POLL_MS);

    // The clearest "quota probably changed" signal there is — re-check right
    // after any PTY session exits (shell or agent — `onExit` fans out over
    // every session) rather than waiting for the next poll tick.
    const unlistenExit = tauriTransport.onExit(refreshQuota);

    return () => {
      clearInterval(usageInterval);
      clearInterval(quotaInterval);
      unlistenExit();
    };
  }, [enabled, refreshUsage, refreshQuota]);

  useWindowFocusChanged((focused) => {
    if (enabled && focused) refreshQuota();
  });

  const fromQuota = quota ? quotaIndicator(quota, machine) : null;
  return fromQuota ?? heuristicIndicator(warning, machine);
}
