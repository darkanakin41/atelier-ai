import type { SessionEvent } from "@/lib/sessionStatus";

export type ToolDetail = { toolName?: string; toolTarget?: string };

// Status-transition event kinds a SessionEvent consumer (SessionPane's
// handleEvent, the store's reduceStatus) actually understands. Anything else
// arriving over the status-event channel — e.g. "subagent_start"/
// "subagent_done" (see status_hook_relay.rs/status_integration.rs), metadata
// markers rather than status transitions — must not be forwarded as a
// SessionEvent, or a consumer's fallback branch (SessionPane's `else` clears
// the pending permission-prompt tool) fires on an event it was never meant to
// see.
const KNOWN_SESSION_EVENTS = new Set(["started", "blocked", "done", "submitted", "focused", "exited"]);

// Correlates the hook relay's "tool" event (fired for every tool call, not
// just ones needing permission — see status_hook_relay.rs) with the next
// "blocked" event for the same session, so a permission prompt's detail is
// attached without treating "tool" as a status transition on its own. Pure
// so it can run identically from a per-pane subscriber (while mounted) and
// the app-lifetime global listener (see globalStatusListener.ts) that keeps
// tracking a session's status while its workspace is backgrounded.
export function correlateStatusEvent(
  event: string,
  detail: ToolDetail,
  pendingTool: ToolDetail | undefined,
): { sessionEvent: SessionEvent | undefined; nextPendingTool: ToolDetail | undefined } {
  if (event === "tool") {
    return { sessionEvent: undefined, nextPendingTool: detail };
  }
  if (event === "blocked" && (pendingTool?.toolName || pendingTool?.toolTarget)) {
    return { sessionEvent: { type: "blocked", ...pendingTool }, nextPendingTool: undefined };
  }
  const nextPendingTool = event === "started" || event === "done" ? undefined : pendingTool;
  if (!KNOWN_SESSION_EVENTS.has(event)) {
    return { sessionEvent: undefined, nextPendingTool };
  }
  return { sessionEvent: event as SessionEvent, nextPendingTool };
}

// A given ptyId's pending tool detail is one fact, not two — shared here so
// usePtySession's per-pane subscription (drives pane-local UI while mounted)
// and globalStatusListener's app-lifetime subscription (drives the store's
// canonical status, including while backgrounded) can't observe diverging
// answers to "is a tool call currently pending for this session".
const pendingToolByPtyId = new Map<string, ToolDetail>();

export function applyStatusEvent(ptyId: string, event: string, detail: ToolDetail): SessionEvent | undefined {
  const { sessionEvent, nextPendingTool } = correlateStatusEvent(event, detail, pendingToolByPtyId.get(ptyId));
  if (nextPendingTool) pendingToolByPtyId.set(ptyId, nextPendingTool);
  else pendingToolByPtyId.delete(ptyId);
  return sessionEvent;
}

// Called once a ptyId's session is genuinely gone (not just backgrounded) —
// see usePtySession's isPtySessionStillMounted guard — so this cache doesn't
// grow forever across a long-running app session.
export function clearPendingTool(ptyId: string) {
  pendingToolByPtyId.delete(ptyId);
}

// Test-only: reset the module-level cache between tests.
export function __resetPendingToolCache() {
  pendingToolByPtyId.clear();
}
