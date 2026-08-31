import type { SessionEvent } from "@/lib/sessionStatus";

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

// A given ptyId's correlation state is one fact, not several — shared here so
// usePtySession's per-pane subscription (drives pane-local UI while mounted)
// and globalStatusListener's app-lifetime subscription (drives the store's
// canonical status, including while backgrounded) can't observe diverging
// answers to "is a tool call / subagent currently pending for this session".
const pendingStateByPtyId = new Map<string, PendingState>();

export function applyStatusEvent(ptyId: string, event: string, detail: ToolDetail): SessionEvent | undefined {
  const currentState = pendingStateByPtyId.get(ptyId) ?? INITIAL_PENDING_STATE;
  const { sessionEvent, nextState } = correlateStatusEvent(event, detail, currentState);
  if (nextState.pendingTool || nextState.pendingSubagents > 0 || nextState.doneDeferred) {
    pendingStateByPtyId.set(ptyId, nextState);
  } else {
    pendingStateByPtyId.delete(ptyId);
  }
  return sessionEvent;
}

// Called once a ptyId's session is genuinely gone (not just backgrounded) —
// see usePtySession's isPtySessionStillMounted guard — so this cache doesn't
// grow forever across a long-running app session.
export function clearPendingState(ptyId: string) {
  pendingStateByPtyId.delete(ptyId);
}

// Test-only: reset the module-level cache between tests.
export function __resetPendingStateCache() {
  pendingStateByPtyId.clear();
}
