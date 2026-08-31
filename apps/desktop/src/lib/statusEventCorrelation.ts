import type { SessionEvent } from "@/lib/sessionStatus";
import { scheduleDone, cancelPendingDone, __resetDoneDebounce } from "@/lib/statusDoneDebounce";

export type ToolDetail = { toolName?: string; toolTarget?: string };

// Per-ptyId correlation state: the tool call awaiting a "blocked" event, how
// many dispatched subagents ("subagent_start" from a Task-tool dispatch) are
// still outstanding, and whether a "done" arrived while one was still
// running and its transition is waiting to be replayed.
export type PendingState = {
  pendingTool: ToolDetail | undefined;
  pendingSubagents: number;
  doneDeferred: boolean;
};

const INITIAL_PENDING_STATE: PendingState = Object.freeze({
  pendingTool: undefined,
  pendingSubagents: 0,
  doneDeferred: false,
});

// "started"/"submitted" are turn boundaries: whatever a previous turn left
// outstanding can no longer be trusted, since the events carry no subagent
// id to reconcile against (status_hook_relay.rs says so explicitly). A
// subagent whose "subagent_start" arrived but whose "subagent_done" never
// will — permission denied, the turn interrupted, the subagent crashing —
// would otherwise wedge pendingSubagents above zero forever and defer every
// later "done" for the rest of the session's life. Reset to the initial
// state rather than clearing fields piecemeal, so a new field added here
// later can't reintroduce the same wedge by being forgotten in this list.
const TURN_BOUNDARY_EVENTS = new Set(["started", "submitted"]);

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

function deliver(ptyId: string, event: SessionEvent, emit: (event: SessionEvent) => void) {
  emit(event);
  // Snapshot before iterating: a listener that (un)subscribes in response to
  // this same event must not change which listeners this delivery reaches.
  const listeners = paneListenersByPtyId.get(ptyId);
  if (listeners) for (const listener of [...listeners]) listener(event);
}

// Emit-callback rather than a return value: a "done" transition is debounced
// (see statusDoneDebounce.ts) and so can't always be delivered synchronously
// within this call — every event kind goes through the same `emit` path so
// callers don't need two different ways to receive a SessionEvent.
//
// Call this from exactly one place per raw status-event stream (today:
// globalStatusListener's app-lifetime Tauri subscription) — see the note on
// pendingStateByPtyId above for why a second independent caller corrupts the
// correlation.
export function applyStatusEvent(
  ptyId: string,
  event: string,
  detail: ToolDetail,
  emit: (event: SessionEvent) => void,
): void {
  const currentState = pendingStateByPtyId.get(ptyId) ?? INITIAL_PENDING_STATE;
  const { sessionEvent, nextState } = correlateStatusEvent(event, detail, currentState);
  if (nextState.pendingTool || nextState.pendingSubagents > 0 || nextState.doneDeferred) {
    pendingStateByPtyId.set(ptyId, nextState);
  } else {
    pendingStateByPtyId.delete(ptyId);
  }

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
