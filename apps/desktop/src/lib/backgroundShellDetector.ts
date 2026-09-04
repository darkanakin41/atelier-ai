import { invoke } from "@tauri-apps/api/core";
import { createShellActivityTracker } from "./shellActivityTracker";

// How often the shared poll re-checks every ready session's PTY
// child-process tree, in one batched backend call.
const POLL_INTERVAL_MS = 3000;

// Delay before a session's first poll, which captures the baseline
// descendant set (see startTracking) — gives an agent's own startup
// children (e.g. an MCP server subprocess) time to spawn before they're
// baselined as "expected", rather than racing a poll against process
// startup.
const BASELINE_SETTLE_MS = 5000;

// A batch call is now shared across every tracked pane rather than scoped to
// one, so a single hung `invoke` (no response ever arrives) would otherwise
// wedge `inFlight` forever and silently stop background-shell detection for
// every pane, not just one. Racing against this timeout bounds that: a call
// that outlives it is treated as failed (see the `undefined` handling below)
// so the shared poll always recovers on its own.
const FETCH_TIMEOUT_MS = 10000;

// undefined means the backend call failed (or timed out) — distinct from an
// empty map, so a transient IPC error can't be mistaken for "no children for
// anyone" and flip a real indicator off (see tick's `result === undefined`
// guard below).
async function fetchDescendantsBatch(ptyIds: string[]): Promise<Record<string, number[]> | undefined> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      invoke<Record<string, number[]>>("pty_background_children_batch", { ids: ptyIds }),
      new Promise<undefined>((resolve) => {
        timeoutHandle = setTimeout(() => resolve(undefined), FETCH_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeoutHandle);
  }
}

type TrackedSession = {
  observe: (pids: number[]) => void;
  ready: boolean;
  settleTimer: ReturnType<typeof setTimeout>;
};

// Keyed by ptyId, not per-pane-mount: a pane backgrounding (workspace
// switched away from) unmounts the React component but leaves the Rust PTY —
// and anything running under it — alive, so tracking must keep running too
// (see usePtySession.ts, which calls stopTracking only once the session is
// genuinely gone, not on every unmount). startTracking is idempotent so a
// reattach's onConnected can call it again without double-polling.
const tracked = new Map<string, TrackedSession>();

// One shared interval for every tracked ptyId, instead of one independent
// 3s interval per pane — a single batched `pty_background_children_batch`
// call per tick covers every ready session, so the backend enumerates the
// process table once per tick no matter how many panes are tracked.
let sharedInterval: ReturnType<typeof setInterval> | undefined;
let inFlight = false;
// A session settling while a batch is already in flight would otherwise be
// silently dropped until the next scheduled interval tick, up to
// POLL_INTERVAL_MS later — the very race BASELINE_SETTLE_MS exists to avoid.
// Only the settle path arms this (see startTracking below), never a plain
// interval-triggered `tick()` call — arming it there too would turn any call
// slower than POLL_INTERVAL_MS into a gapless back-to-back loop instead of a
// bounded, once-more rerun.
let rerunRequested = false;

async function tick(): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  try {
    // Looped rather than a single pass: a rerun queued by a session settling
    // mid-fetch (see `rerunRequested` above) is drained here immediately
    // instead of waiting for the next interval tick, and the flag is reset
    // at the top of every iteration so it can't outlive this call on any
    // exit path (return, throw, or the normal loop condition).
    do {
      rerunRequested = false;
      const readyIds = [...tracked.entries()].filter(([, session]) => session.ready).map(([id]) => id);
      if (readyIds.length === 0) break;

      const result = await fetchDescendantsBatch(readyIds);
      if (result === undefined) continue;
      for (const id of readyIds) {
        // Re-check after the await: stopTracking may have removed this id,
        // or a stop+restart may have replaced it with a fresh (not-yet-ready)
        // session for the same ptyId, while the batched call was in flight —
        // `session?.ready` excludes both, so a stale observation is never
        // fed to a session it wasn't actually captured for.
        const session = tracked.get(id);
        if (session?.ready) session.observe(result[id] ?? []);
      }
    } while (rerunRequested);
  } finally {
    inFlight = false;
    rerunRequested = false;
  }
}

function ensureSharedInterval(): void {
  if (sharedInterval !== undefined) return;
  sharedInterval = setInterval(() => void tick(), POLL_INTERVAL_MS);
}

function stopSharedIntervalIfIdle(): void {
  if (tracked.size > 0 || sharedInterval === undefined) return;
  clearInterval(sharedInterval);
  sharedInterval = undefined;
}

// Starts (idempotently) tracking `ptyId`'s descendant processes on the
// shared poll and reports present/absent "shell" transitions to `onChange`
// — see shellActivityTracker.ts for the baseline/persistence-filter
// algorithm this applies to each observation's raw descendant list.
export function startTracking(ptyId: string, onChange: (present: boolean) => void): void {
  if (tracked.has(ptyId)) return;

  const observe = createShellActivityTracker(onChange);
  const settleTimer = setTimeout(() => {
    const session = tracked.get(ptyId);
    if (!session) return;
    session.ready = true;
    if (inFlight) {
      rerunRequested = true;
    } else {
      void tick();
    }
  }, BASELINE_SETTLE_MS);

  tracked.set(ptyId, { observe, ready: false, settleTimer });
  ensureSharedInterval();
}

export function stopTracking(ptyId: string): void {
  const session = tracked.get(ptyId);
  if (!session) return;
  clearTimeout(session.settleTimer);
  tracked.delete(ptyId);
  stopSharedIntervalIfIdle();
}

// Test-only: tear down and forget every tracked session between tests, and
// reset the shared in-flight/rerun flags too — a test that resolves a mocked
// invoke() without awaiting the resulting microtask can otherwise leave
// `inFlight` (or a queued `rerunRequested`) true past the test boundary,
// silently swallowing the next test's first tick.
export function __resetBackgroundShellTracking(): void {
  for (const ptyId of [...tracked.keys()]) stopTracking(ptyId);
  inFlight = false;
  rerunRequested = false;
}
