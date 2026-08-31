import { invoke } from "@tauri-apps/api/core";
import { subscribeById } from "./tauriEventSubscription";
import { createShellActivityTracker } from "./shellActivityTracker";

type RemoteShellChildrenPayload = { id: string; pids: number[]; rootPid: number };

// Delay before an observation is allowed to become the baseline — mirrors
// backgroundShellDetector.ts's BASELINE_SETTLE_MS, same reasoning (give an
// agent's own startup children time to spawn before they're baselined as
// "expected"). Anchored to the first observation actually RECEIVED (not to
// when tracking started): the Rust side already withholds every tick until
// the root-pid marker exists, so an observation's arrival time already
// reflects however long the remote launch itself took — anchoring to local
// PTY spawn instead would double-count that (or worse, undercount it on a
// slow remote launch, baselining from an all-but-empty tree the instant the
// marker lands).
const BASELINE_SETTLE_MS = 5000;

// The remote poll cadence (commands::remote_process_tree, mirroring
// status_watch_remote_start) is 1s, backing off to 5s once SSH multiplexing
// latches broken — faster than local's 3s poll. shellActivityTracker's
// persistence filter is observation-count-based, not time-based, so a
// straight default of 2 would only require ~1-2s of survival remotely
// (routine foreground `git`/`rg`/build calls easily exceed that) instead of
// the ~3s the local tuning intends. 3 observations approximates that at the
// 1s cadence; it's conservative (slower, not faster) once backoff kicks in.
const REQUIRED_CONSECUTIVE_OBSERVATIONS = 3;

type TrackedSession = {
  stop: () => void;
  // Mutable so a detected root-pid change (see below) can swap in a fresh
  // tracker/baseline without tearing down and re-registering the whole
  // subscription+watch.
  onObservation: (payload: RemoteShellChildrenPayload) => void;
};

// Keyed by ptyId, same lifecycle contract as backgroundShellDetector.ts's
// local tracker: a pane backgrounding (workspace switched away from)
// unmounts the React component but leaves the remote poll thread (Rust-
// owned, see commands::remote_process_tree) running, so tracking must keep
// running too — usePtySession.ts calls stopTracking only once the session
// is genuinely gone. startTracking is idempotent so a reattach's
// onConnected can call it again without double-registering.
const tracked = new Map<string, TrackedSession>();

// Starts (idempotently) the Rust-owned remote poll for `ptyId` (over the
// same SSH ControlMaster connection status_watch_remote_start already
// multiplexes onto when one exists, at the same 1s/5s backoff cadence — see
// commands::remote_process_tree) and reports present/absent "shell"
// transitions to `onChange`.
export function startTracking(
  ptyId: string,
  host: string,
  rootPidPath: string,
  onChange: (present: boolean) => void,
): void {
  if (tracked.has(ptyId)) return;

  let lastRootPid: number | undefined;
  // undefined until the first observation actually arrives; also reset to
  // undefined on a root-pid change below so a re-baseline gets its own fresh
  // settle window rather than inheriting the original one's (possibly
  // already-elapsed) clock.
  let settleFrom: number | undefined;
  let observe = createShellActivityTracker(onChange, REQUIRED_CONSECUTIVE_OBSERVATIONS);

  const session: TrackedSession = {
    stop: () => {},
    onObservation: (payload) => {
      // The marker path is stable across an app restart (ptyId embeds a
      // persisted sessionId+epoch) — a root pid that changes mid-tracking
      // means the marker briefly reflected a previous run's stale pid
      // before this session's own launch script overwrote it. Re-baseline
      // from scratch rather than comparing a fresh descendant set against a
      // baseline captured from a foreign process tree.
      if (lastRootPid !== undefined && payload.rootPid !== lastRootPid) {
        observe = createShellActivityTracker(onChange, REQUIRED_CONSECUTIVE_OBSERVATIONS);
        settleFrom = undefined;
      }
      lastRootPid = payload.rootPid;
      settleFrom ??= Date.now();
      if (Date.now() - settleFrom < BASELINE_SETTLE_MS) return;
      observe(payload.pids);
    },
  };

  const unsubscribe = subscribeById<RemoteShellChildrenPayload>(
    "remote-shell-children",
    ptyId,
    (payload) => session.onObservation(payload),
  );
  void invoke("remote_shell_watch_start", { id: ptyId, host, rootPidPath }).catch(() => {});

  session.stop = () => {
    unsubscribe();
    void invoke("remote_shell_watch_stop", { id: ptyId }).catch(() => {});
  };
  tracked.set(ptyId, session);
}

export function stopTracking(ptyId: string): void {
  tracked.get(ptyId)?.stop();
  tracked.delete(ptyId);
}

// Test-only: tear down and forget every tracked session between tests.
export function __resetRemoteBackgroundShellTracking(): void {
  for (const session of tracked.values()) session.stop();
  tracked.clear();
}
