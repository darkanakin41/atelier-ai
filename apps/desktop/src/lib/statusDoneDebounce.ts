// A "done" reading can be transient: a stray hook event, or one classifyScreen
// poll catching the terminal mid-render on an idle-looking frame while the
// agent is still actively working (see usePtySession.ts's classify loop).
// Committing it to the UI on first sight causes a visible flicker to "done"
// and back to "working". Holding it for a short window — canceled the moment
// another status event confirms a real, different transition for the same
// session (see statusEventCorrelation.ts's applyStatusEvent: a metadata-only
// event that correlates to nothing does NOT cancel — a stray "tool" or an
// unmatched "subagent_done" isn't evidence the pending done was wrong)
// — absorbs that noise without delaying a genuine completion by more than
// this window.
export const DONE_DEBOUNCE_MS = 500;

// Keyed by an arbitrary caller-chosen string, not necessarily a bare ptyId —
// callers debouncing more than one transport for the same session (see
// usePtySession.ts's separate hook-path vs. classify-path timers) key by a
// composite string instead, so the two transports don't cancel each other.
// Stores the commit callback alongside the timer so a pending done can be
// flushed on demand (see flushPendingDone) rather than only fired-by-timer
// or discarded — a classification that was already correct when it was
// read (e.g. a pane tearing down, see usePtySession.ts's cleanup) must not
// simply vanish just because nothing will observe the timer firing later.
const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; commit: () => void }>();

export function scheduleDone(key: string, commit: () => void) {
  cancelPendingDone(key);
  const timer = setTimeout(() => {
    timers.delete(key);
    commit();
  }, DONE_DEBOUNCE_MS);
  timers.set(key, { timer, commit });
}

export function cancelPendingDone(key: string) {
  const pending = timers.get(key);
  if (pending === undefined) return;
  clearTimeout(pending.timer);
  timers.delete(key);
}

// Commits a still-pending done immediately instead of waiting out the rest
// of the window — for a teardown that has no later opportunity to observe
// the timer firing (see usePtySession.ts's unmount cleanup), discarding a
// classification that was genuinely correct when it was read would lose it
// for good rather than merely delay it.
export function flushPendingDone(key: string) {
  const pending = timers.get(key);
  if (pending === undefined) return;
  clearTimeout(pending.timer);
  timers.delete(key);
  pending.commit();
}

// Test-only: reset module-level timers between tests.
export function __resetDoneDebounce() {
  for (const pending of timers.values()) clearTimeout(pending.timer);
  timers.clear();
}
