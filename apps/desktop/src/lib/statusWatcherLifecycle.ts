// Whether a status watcher needs to be (re)registered for this PTY connection.
// A genuine fresh spawn (attached === false) needs one; a reattach to an
// already-running session (attached === true) must NOT re-invoke
// status_watch_start — doing so on every reattach was the root cause of a
// background-unmount bug: it truncates the status file and churns a watcher
// that's already alive (see usePtySession.ts).
export function shouldStartStatusWatcher(deterministic: boolean, attached: boolean): boolean {
  return deterministic && !attached;
}

// Whether the status watcher (and its cached pending-tool detail) for this
// PTY should be torn down on unmount. Only true once the session is
// genuinely gone (closed/reset/workspace removed) — a pane merely
// backgrounding must leave the watcher running so globalStatusListener keeps
// receiving status transitions for it.
export function shouldStopStatusWatcher(deterministic: boolean, sessionStillMounted: boolean): boolean {
  return deterministic && !sessionStillMounted;
}
