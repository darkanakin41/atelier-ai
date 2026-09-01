import type { BackgroundSource, SessionEvent } from "@/lib/sessionStatus";
import { scheduleDone, cancelPendingDone, __resetDoneDebounce } from "@/lib/statusDoneDebounce";

export type ToolDetail = { toolName?: string; toolTarget?: string };

// Per-ptyId correlation state: the tool call awaiting a "blocked" event, how
// many dispatched subagents ("subagent_start" from a Task-tool dispatch) or
// Workflow runs ("workflow_start") are still outstanding, which artifact
// URLs are currently watched, whether a Monitor watch has been armed since
// the last turn boundary, whether a ScheduleWakeup is currently armed, and
// whether a "done" arrived while a subagent was still running and its
// transition is waiting to be replayed.
export type PendingState = {
  pendingTool: ToolDetail | undefined;
  pendingSubagents: number;
  pendingWorkflows: number;
  // A flag, not a count like pendingWorkflows/pendingSubagents: there is no
  // "monitor_done" event to decrement it (see status_hook_relay.rs's
  // build_status_lines) — a Monitor watch's presence is only ever known via
  // its start, so "at least one was dispatched since the last turn boundary"
  // is all this state can honestly express (PreToolUse fires before the
  // permission decision, so a denied call still sets this).
  pendingMonitor: boolean;
  // Keyed by artifact URL, not counted like pendingWorkflows: unlike a
  // Workflow dispatch (which carries no id to correlate against — every
  // "workflow_start"/"workflow_done" is fungible), an artifact "watch"/
  // "unwatch" call names the specific URL it targets (the status line's
  // tool_target — see status_hook_relay.rs). An unkeyed count would double
  // itself on a repeat "watch" of an already-watched artifact (the tool
  // reports "already connected", arming nothing new) and would let an
  // "unwatch" of a URL that was never watched decrement a *different*
  // watch's count out from under it. A Set of URLs makes both a no-op: a
  // repeat "watch" doesn't grow it, and an "unwatch" only ever removes the
  // one URL it names.
  pendingWatchUrls: ReadonlySet<string>;
  // A flag like pendingMonitor, not a count — a ScheduleWakeup call arms (or
  // re-arms) *the* schedule for this session, not one of several fungible
  // ones, so "is a schedule currently armed" is genuinely binary. Unlike
  // pendingMonitor, this DOES have a real disarm signal ("scheduled_off"
  // from a `stop: true` call — see status_hook_relay.rs), so it isn't
  // limited to the turn-boundary-only backstop the way pendingMonitor is.
  pendingScheduled: boolean;
  doneDeferred: boolean;
};

const INITIAL_PENDING_STATE: PendingState = Object.freeze({
  pendingTool: undefined,
  pendingSubagents: 0,
  pendingWorkflows: 0,
  pendingMonitor: false,
  pendingWatchUrls: new Set<string>(),
  pendingScheduled: false,
  doneDeferred: false,
});

// "started"/"submitted" are turn boundaries, and "exited" ends the session
// outright: whatever a previous turn left outstanding can no longer be
// trusted, since the events carry no subagent/workflow id to reconcile
// against (status_hook_relay.rs says so explicitly). A subagent whose
// "subagent_start" arrived but whose "subagent_done" never will — permission
// denied, the turn interrupted, the subagent crashing — would otherwise
// wedge pendingSubagents above zero forever and defer every later "done" for
// the rest of the session's life; a Workflow dispatch (or an artifact watch)
// denied or interrupted before its "workflow_done" ("watch_done") would
// likewise leave the `workflow`/`watch` backgroundActivity badge latched on
// until the pane's next turn. A Monitor watch has no "done" event at all
// (see status_hook_relay.rs), so a turn boundary is the ONLY thing that ever
// clears `pendingMonitor` short of the session exiting — not a rare-case
// backstop the way it is for the counted fields. Reset to the initial state
// rather than clearing fields piecemeal, so a new field added here later
// can't reintroduce the same wedge by being forgotten in this list.
//
// "exited" is kept here for a status-file-driven exit, should one ever be
// wired (status_watch.rs's parse_event doesn't emit it today — see
// KNOWN_SESSION_EVENTS below), but it is NOT what closes the badge on a real
// PTY exit: that path (globalExitListener.ts / WorkspacePaneLayer.tsx) calls
// the store's applySessionEvent directly, bypassing this module entirely —
// see applySessionEvent's own "exited" handling in store/workspaces.ts for
// the actual fix. Both a remote session (no "workflow_done" ever) and a
// crashed/killed local one recover the same way: the next real turn
// (started/submitted) resets pendingWorkflows to 0 here, or the pane exiting
// clears backgroundActivity in the store — whichever the session hits first.
const TURN_BOUNDARY_EVENTS = new Set(["started", "submitted", "exited"]);

// Status-transition event kinds a SessionEvent consumer (SessionPane's
// handleEvent, the store's reduceStatus) actually understands. Anything else
// arriving over the status-event channel — e.g. "subagent_start"/
// "subagent_done" (see status_hook_relay.rs/status_integration.rs), metadata
// markers rather than status transitions — must not be forwarded as a
// SessionEvent, or a consumer's fallback branch (SessionPane's `else` clears
// the pending permission-prompt tool) fires on an event it was never meant to
// see.
const KNOWN_SESSION_EVENTS = new Set(["started", "blocked", "done", "submitted", "focused", "exited"]);

// Correlates three things the raw status-event stream can't express on its
// own, all keyed off the same per-ptyId state so they can't diverge:
//
// 1. the hook relay's "tool" event (fired for every tool call, not just ones
//    needing permission — see status_hook_relay.rs) with the next "blocked"
//    event, so a permission prompt's detail is attached without treating
//    "tool" as a status transition on its own;
// 2. "subagent_start"/"subagent_done" (a Task-tool dispatch and its
//    SubagentStop — see status_integration.rs) into a pending-subagent
//    count, since neither is a status transition either;
// 3. a "done" that arrives while pendingSubagents > 0 — the root turn ended
//    but a dispatched subagent is still running, so the transition is
//    deferred (mirrors reduceStatus's existing done-while-blocked guard,
//    one layer up) and replayed once the last "subagent_done" brings the
//    count back to zero.
//
// Pure so it can run identically from a per-pane subscriber (while mounted)
// and the app-lifetime global listener (see globalStatusListener.ts) that
// keeps tracking a session's status while its workspace is backgrounded.
export function correlateStatusEvent(
  event: string,
  detail: ToolDetail,
  state: PendingState,
): { sessionEvent: SessionEvent | undefined; nextState: PendingState } {
  if (TURN_BOUNDARY_EVENTS.has(event)) {
    return { sessionEvent: event as SessionEvent, nextState: { ...INITIAL_PENDING_STATE } };
  }
  if (event === "tool") {
    return { sessionEvent: undefined, nextState: { ...state, pendingTool: detail } };
  }
  if (event === "subagent_start") {
    return { sessionEvent: undefined, nextState: { ...state, pendingSubagents: state.pendingSubagents + 1 } };
  }
  if (event === "subagent_done") {
    const pendingSubagents = Math.max(0, state.pendingSubagents - 1);
    if (pendingSubagents === 0 && state.doneDeferred) {
      return { sessionEvent: "done", nextState: { ...state, pendingSubagents, doneDeferred: false } };
    }
    return { sessionEvent: undefined, nextState: { ...state, pendingSubagents } };
  }
  // Counted (not a plain flag) so two overlapping Workflow dispatches on the
  // same ptyId don't have the first "workflow_done" clear the badge while
  // the second run is still going — applyStatusEvent below toggles
  // backgroundActivity only when this count crosses zero in either
  // direction, not on every raw event.
  if (event === "workflow_start") {
    return { sessionEvent: undefined, nextState: { ...state, pendingWorkflows: state.pendingWorkflows + 1 } };
  }
  if (event === "workflow_done") {
    return { sessionEvent: undefined, nextState: { ...state, pendingWorkflows: Math.max(0, state.pendingWorkflows - 1) } };
  }
  // No corresponding "monitor_done" branch — see PendingState's pendingMonitor
  // field comment for why a Monitor watch is a flag, not a count, and is only
  // ever cleared by a turn boundary (handled above) or the session exiting.
  if (event === "monitor_start") {
    return { sessionEvent: undefined, nextState: { ...state, pendingMonitor: true } };
  }
  // Keyed by URL (see PendingState's pendingWatchUrls field comment) — a
  // missing target (the tool's `url` param wasn't present on the status
  // line) has nothing to key on, so it's a no-op rather than guessing.
  if (event === "watch_start") {
    if (!detail.toolTarget) return { sessionEvent: undefined, nextState: state };
    const pendingWatchUrls = new Set(state.pendingWatchUrls);
    pendingWatchUrls.add(detail.toolTarget);
    return { sessionEvent: undefined, nextState: { ...state, pendingWatchUrls } };
  }
  if (event === "watch_done") {
    if (!detail.toolTarget || !state.pendingWatchUrls.has(detail.toolTarget)) {
      return { sessionEvent: undefined, nextState: state };
    }
    const pendingWatchUrls = new Set(state.pendingWatchUrls);
    pendingWatchUrls.delete(detail.toolTarget);
    return { sessionEvent: undefined, nextState: { ...state, pendingWatchUrls } };
  }
  // "scheduled_on"/"scheduled_off" toggle the separate `scheduled` field
  // (see applyStatusEvent's onScheduledChange callback below), not a
  // backgroundActivity source — a session parked on a schedule is a
  // different axis from "doing background work" (see PendingState's
  // pendingScheduled field comment).
  if (event === "scheduled_on") {
    return { sessionEvent: undefined, nextState: { ...state, pendingScheduled: true } };
  }
  if (event === "scheduled_off") {
    return { sessionEvent: undefined, nextState: { ...state, pendingScheduled: false } };
  }
  if (event === "blocked" && (state.pendingTool?.toolName || state.pendingTool?.toolTarget)) {
    return {
      sessionEvent: { type: "blocked", ...state.pendingTool },
      nextState: { ...state, pendingTool: undefined },
    };
  }
  if (event === "done" && state.pendingSubagents > 0) {
    return { sessionEvent: undefined, nextState: { ...state, pendingTool: undefined, doneDeferred: true } };
  }
  // "started"/"submitted" are handled above (TURN_BOUNDARY_EVENTS), so the
  // only pendingTool-clearing case left here is a "done" that committed
  // immediately (no subagent was pending).
  const pendingTool = event === "done" ? undefined : state.pendingTool;
  if (!KNOWN_SESSION_EVENTS.has(event)) {
    return { sessionEvent: undefined, nextState: { ...state, pendingTool } };
  }
  return { sessionEvent: event as SessionEvent, nextState: { ...state, pendingTool } };
}

// A given ptyId's correlation state is one fact, not several — mutated in
// exactly one place (applyStatusEvent, called only from globalStatusListener,
// the single app-lifetime subscriber to the raw status-event channel — see
// subscribePaneStatusEvents below for how pane-local code gets the result
// without re-running correlation itself). Two independent callers each
// calling correlateStatusEvent against this same mutable state for the same
// raw event would corrupt it: the second call would see state the first
// already consumed and silently produce a different (usually empty) result —
// benign for a plain "tool"/"blocked" re-read, but for the subagent-deferred
// "done" replay it means the second call sees pendingSubagents already back
// at zero and doneDeferred already cleared, so it never reschedules what the
// first call's processing effectively requires. Single-owner mutation is
// what makes the debounce safe.
const pendingStateByPtyId = new Map<string, PendingState>();

// Pane-local UI (PermissionGate detail, onFirstSubmit) needs the same
// correlated SessionEvent the store gets, without re-running correlation
// itself (see the note on pendingStateByPtyId above). usePtySession
// subscribes here instead of calling applyStatusEvent directly.
const paneListenersByPtyId = new Map<string, Set<(event: SessionEvent) => void>>();

export function subscribePaneStatusEvents(ptyId: string, listener: (event: SessionEvent) => void): () => void {
  let listeners = paneListenersByPtyId.get(ptyId);
  if (!listeners) {
    listeners = new Set();
    paneListenersByPtyId.set(ptyId, listeners);
  }
  listeners.add(listener);
  return () => {
    // Re-look up rather than close over `listeners`: if this ptyId's last
    // listener already unsubscribed (deleting the map entry) and a new one
    // registered since (creating a fresh Set), a stale call here must not
    // delete the live Set out from under it.
    const current = paneListenersByPtyId.get(ptyId);
    if (current !== listeners) return;
    current.delete(listener);
    if (current.size === 0) paneListenersByPtyId.delete(ptyId);
  };
}

// Calls `fire` only when a boolean's presence actually changed — shared by
// every toggled field in applyStatusEvent below (backgroundActivity sources
// AND `scheduled`), whether the underlying PendingState field is a count
// (crossing the zero boundary in either direction) or a flag compared
// directly. `fire` takes just the new value, not a callback shape of its
// own, so one helper covers onBackgroundActivity's `(source, present)` and
// onScheduledChange's bare `(scheduled)` alike — call sites close over
// whichever callback and extra args they need. One helper rather than a
// copy-pasted "was vs is, fire on change" block per toggled field, per this
// project's DRY convention.
function fireIfToggled(wasPresent: boolean, isPresent: boolean, fire: (present: boolean) => void) {
  if (isPresent !== wasPresent) fire(isPresent);
}

function deliver(ptyId: string, event: SessionEvent, emit: (event: SessionEvent) => void) {
  emit(event);
  // Snapshot before iterating: a listener that (un)subscribes in response to
  // this same event must not change which listeners this delivery reaches.
  const listeners = paneListenersByPtyId.get(ptyId);
  if (listeners) for (const listener of [...listeners]) listener(event);
}

type ApplyStatusEventCallbacks = {
  emit: (event: SessionEvent) => void;
  onBackgroundActivity?: (source: BackgroundSource, present: boolean) => void;
  onScheduledChange?: (scheduled: boolean) => void;
};

// `emit`, `onBackgroundActivity`, and `onScheduledChange` bundled into one
// options object rather than three trailing positional params — a caller
// that only wants the third no longer has to pass `undefined` for the
// second, and a future fourth axis is one more named field, not another
// position to thread through every call site (flagged during #451's review:
// "the API has reached its limit"). Still three independent callbacks, not
// one shape: a backgroundActivity toggle and the `scheduled` flag are each a
// different axis from a SessionEvent status transition (see sessionStatus.ts
// and workspaceTypes.ts's `Session.scheduled`), and none needs another's
// debounce/deferral machinery, so conflating them onto one callback would
// force every consumer to filter shapes it doesn't care about out of the
// others. `emit` is a callback rather than a return value because a "done"
// transition is debounced (see statusDoneDebounce.ts) and so can't always be
// delivered synchronously within this call — every event kind goes through
// the same `emit` path so callers don't need two different ways to receive a
// SessionEvent.
//
// Call this from exactly one place per raw status-event stream (today:
// globalStatusListener's app-lifetime Tauri subscription) — see the note on
// pendingStateByPtyId above for why a second independent caller corrupts the
// correlation.
export function applyStatusEvent(
  ptyId: string,
  event: string,
  detail: ToolDetail,
  { emit, onBackgroundActivity, onScheduledChange }: ApplyStatusEventCallbacks,
): void {
  const currentState = pendingStateByPtyId.get(ptyId) ?? INITIAL_PENDING_STATE;
  const { sessionEvent, nextState } = correlateStatusEvent(event, detail, currentState);
  if (
    nextState.pendingTool ||
    nextState.pendingSubagents > 0 ||
    nextState.pendingWorkflows > 0 ||
    nextState.pendingMonitor ||
    nextState.pendingWatchUrls.size > 0 ||
    nextState.pendingScheduled ||
    nextState.doneDeferred
  ) {
    pendingStateByPtyId.set(ptyId, nextState);
  } else {
    pendingStateByPtyId.delete(ptyId);
  }

  fireIfToggled(currentState.pendingWorkflows > 0, nextState.pendingWorkflows > 0, (present) =>
    onBackgroundActivity?.("workflow", present),
  );
  fireIfToggled(currentState.pendingMonitor, nextState.pendingMonitor, (present) => onBackgroundActivity?.("monitor", present));
  fireIfToggled(currentState.pendingWatchUrls.size > 0, nextState.pendingWatchUrls.size > 0, (present) =>
    onBackgroundActivity?.("watch", present),
  );
  fireIfToggled(currentState.pendingScheduled, nextState.pendingScheduled, (present) => onScheduledChange?.(present));

  // A metadata-only event that correlates to no transition (e.g. "tool", or
  // an unmatched "subagent_done" — status_integration.rs documents this as
  // expected on remote hosts, where "subagent_start" never installs) is NOT
  // evidence a still-pending "done" should be distrusted; if anything an
  // unmatched subagent_done is evidence the opposite. Only cancel once
  // correlation has actually produced a real transition to deliver instead.
  if (!sessionEvent) return;
  if (sessionEvent === "done") {
    scheduleDone(ptyId, () => deliver(ptyId, "done", emit)); // scheduleDone cancels internally
    return;
  }
  cancelPendingDone(ptyId);
  deliver(ptyId, sessionEvent, emit);
}

// Called once a ptyId's session is genuinely gone (not just backgrounded) —
// see usePtySession's isPtySessionStillMounted guard — so this cache doesn't
// grow forever across a long-running app session.
export function clearPendingState(ptyId: string) {
  pendingStateByPtyId.delete(ptyId);
  cancelPendingDone(ptyId);
}

// Test-only: reset the module-level cache between tests.
export function __resetPendingStateCache() {
  pendingStateByPtyId.clear();
  paneListenersByPtyId.clear();
  __resetDoneDebounce();
}
