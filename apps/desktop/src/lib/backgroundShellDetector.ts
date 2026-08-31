import { invoke } from "@tauri-apps/api/core";
import { createShellActivityTracker } from "./shellActivityTracker";

// How often a tracked session's PTY child-process tree is re-checked.
const POLL_INTERVAL_MS = 3000;

// Delay before the first poll, which captures the baseline descendant set
// (see startTracking) — gives an agent's own startup children (e.g. an MCP
// server subprocess) time to spawn before they're baselined as "expected",
// rather than racing a poll against process startup.
const BASELINE_SETTLE_MS = 5000;

// undefined means the backend call failed — distinct from an empty list, so
// a transient IPC error can't be mistaken for "no children" and flip a real
// indicator off (see startTracking's `children === undefined` guard below).
async function fetchDescendants(ptyId: string): Promise<number[] | undefined> {
  try {
    return await invoke<number[]>("pty_background_children", { id: ptyId });
  } catch {
    return undefined;
  }
}

type TrackedSession = { stop: () => void };

// Keyed by ptyId, not per-pane-mount: a pane backgrounding (workspace
// switched away from) unmounts the React component but leaves the Rust PTY —
// and anything running under it — alive, so tracking must keep running too
// (see usePtySession.ts, which calls stopTracking only once the session is
// genuinely gone, not on every unmount). startTracking is idempotent so a
// reattach's onConnected can call it again without double-polling.
const tracked = new Map<string, TrackedSession>();

// Starts (idempotently) polling `ptyId`'s descendant processes and reports
// present/absent "shell" transitions to `onChange` — see
// shellActivityTracker.ts for the baseline/persistence-filter algorithm this
// applies to each poll's raw descendant list.
export function startTracking(ptyId: string, onChange: (present: boolean) => void): void {
  if (tracked.has(ptyId)) return;

  let disposed = false;
  let inFlight = false;
  let interval: ReturnType<typeof setInterval> | undefined;
  const observe = createShellActivityTracker(onChange);

  const tick = async () => {
    if (disposed || inFlight) return;
    inFlight = true;
    const children = await fetchDescendants(ptyId);
    inFlight = false;
    if (disposed || children === undefined) return;
    observe(children);
  };

  const settleTimer = setTimeout(() => {
    void tick();
    interval = setInterval(() => void tick(), POLL_INTERVAL_MS);
  }, BASELINE_SETTLE_MS);

  tracked.set(ptyId, {
    stop: () => {
      disposed = true;
      clearTimeout(settleTimer);
      if (interval) clearInterval(interval);
    },
  });
}

export function stopTracking(ptyId: string): void {
  tracked.get(ptyId)?.stop();
  tracked.delete(ptyId);
}

// Test-only: tear down and forget every tracked session between tests.
export function __resetBackgroundShellTracking(): void {
  for (const session of tracked.values()) session.stop();
  tracked.clear();
}
