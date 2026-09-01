export type SessionStatus = "blocked" | "working" | "done" | "idle" | "exited";

// A background source a session is currently attentive to, independent of
// (and orthogonal to) its primary SessionStatus — a session can be "done" or
// "idle" and still have a dispatched subagent, a background shell, a running
// Workflow, an active Monitor subscription, or an artifact watch pending.
// This is a modifier axis, not a new primary state — see docs/architecture.md's
// "Background activity & scheduled modifiers" for how each source is detected
// and molecules/StatusBadge for how it renders. "subagent" never actually
// toggles a badge (see statusEventCorrelation.ts) but stays in the union for
// exhaustiveness.
export type BackgroundSource = "subagent" | "shell" | "workflow" | "monitor" | "watch";

// Immutable set-like add/remove, shared by every detector (subagent/shell/
// workflow/monitor/watch, see the epic's other tickets) that maintains a
// session's backgroundActivity list — so two detectors updating the same
// list can't diverge on how duplicates or removals are handled.
export function addBackgroundSource(sources: BackgroundSource[], source: BackgroundSource): BackgroundSource[] {
  return sources.includes(source) ? sources : [...sources, source];
}

export function removeBackgroundSource(sources: BackgroundSource[], source: BackgroundSource): BackgroundSource[] {
  return sources.includes(source) ? sources.filter((s) => s !== source) : sources;
}

/** A "blocked" event optionally carries what it's blocked on — the pending
 * tool call's name/target, correlated on the frontend from the hooks'
 * separate "tool" status-file line (see usePtySession.ts). Plain "blocked"
 * covers the classifyScreen fallback path and hook installs that predate
 * PreToolUse capture, where no tool detail is available. */
export type BlockedEvent = { type: "blocked"; toolName?: string; toolTarget?: string };

export type SessionEvent = "started" | "blocked" | "done" | "submitted" | "focused" | "exited" | BlockedEvent;

export type SessionKind = "agent" | "terminal" | "script" | "file" | "log";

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

  switch (type) {
    case "blocked":
      return "blocked";
    case "submitted":
      return "working";
    case "done":
      // Local agent panes deliberately ignore done-while-blocked (a
      // stray/delayed Stop hook mustn't override an active prompt).
      return current === "working" ? "done" : current;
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
