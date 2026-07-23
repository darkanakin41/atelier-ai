export type SessionStatus = "blocked" | "working" | "done" | "idle" | "exited";

/** A "blocked" event optionally carries what it's blocked on — the pending
 * tool call's name/target, correlated on the frontend from the hooks'
 * separate "tool" status-file line (see usePtySession.ts). Plain "blocked"
 * covers the classifyScreen fallback path and hook installs that predate
 * PreToolUse capture, where no tool detail is available. */
export type BlockedEvent = { type: "blocked"; toolName?: string; toolTarget?: string };

export type SessionEvent = "started" | "blocked" | "done" | "submitted" | "focused" | "exited" | BlockedEvent;

export type SessionKind = "agent" | "terminal" | "watch" | "script" | "preview" | "file" | "log";

function eventKind(event: SessionEvent): Exclude<SessionEvent, BlockedEvent> {
  return typeof event === "string" ? event : event.type;
}

export function reduceStatus(
  current: SessionStatus,
  event: SessionEvent,
  kind: SessionKind,
): SessionStatus {
  const type = eventKind(event);
  if (type === "exited") return "exited";
  if (type === "started") return "working";
  if (current === "exited") return "exited";

  if (kind === "terminal") {
    return type === "submitted" ? "working" : current;
  }
  // "watch" (a view into a session launched on another machine) falls through
  // to the same switch as "agent" below rather than getting its own
  // no-op branch: its only status source is a backend statusEvent broadcast
  // (see usePtyWatch.ts), correlated the same way as a local hook event —
  // "submitted"/"focused" never reach here for a watch pane (those are
  // usePtySession-only synthetic events), so nothing needs excluding.

  switch (type) {
    case "blocked":
      return "blocked";
    case "submitted":
      return "working";
    case "done":
      // A watch pane has no local recovery path (usePtySession re-emits
      // "started"/"done" out of a block for local panes, bumping `current`
      // back to "working"; usePtyWatch does not — see the finding), so a
      // backend blocked → done sequence would otherwise leave it stuck on
      // "blocked". Local agent panes deliberately ignore done-while-blocked
      // (a stray/delayed Stop hook mustn't override an active prompt).
      return current === "working" || (kind === "watch" && current === "blocked") ? "done" : current;
    case "focused":
      return current === "done" ? "idle" : current;
    default:
      return current;
  }
}

export function needsCloseConfirm(status: SessionStatus): boolean {
  return status === "working" || status === "blocked";
}

// Single source of truth for "what color represents this status" — consumed by
// StatusDot's inline glow and anywhere else (e.g. NotificationCenter's row
// accent bar) that needs the raw color rather than a status dot element.
export function statusAccentColor(status: SessionStatus): string {
  switch (status) {
    case "blocked":
      return "var(--primary)";
    case "working":
      return "var(--pulse)";
    case "done":
      return "var(--sky)";
    case "exited":
      return "var(--destructive)";
    case "idle":
      return "transparent";
  }
}

// Shared by every "how many sessions need attention" consumer (WorkspaceRow's
// per-workspace badge, the global header/status-bar chip, the sidebar rollup)
// so they can't drift into disagreeing counts.
export function countByStatus(sessions: { status: SessionStatus }[], status: SessionStatus): number {
  return sessions.filter((s) => s.status === status).length;
}

const PRIORITY: SessionStatus[] = ["blocked", "done", "working", "idle"];

export function aggregateStatus(
  sessions: { status: SessionStatus; kind: SessionKind }[],
): SessionStatus {
  const active = sessions.filter((s) => s.status !== "exited");
  if (active.length === 0) return sessions.length > 0 ? "exited" : "idle";
  for (const status of PRIORITY) {
    if (active.some((s) => s.status === status)) return status;
  }
  return "idle";
}
