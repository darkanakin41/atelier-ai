import { NEEDS_YOU } from "@/lib/blockedSessionLabel";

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

export type SessionEvent = "started" | "blocked" | "done" | "submitted" | "focused" | "exited";

export type SessionKind = "agent" | "terminal" | "script" | "file" | "log";

export function reduceStatus(
  current: SessionStatus,
  event: SessionEvent,
  kind: SessionKind,
): SessionStatus {
  if (event === "exited") return "exited";
  if (event === "started") return "working";
  if (current === "exited") return "exited";

  if (kind === "terminal") {
    return event === "submitted" ? "working" : current;
  }

  switch (event) {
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

export function statusSpokenWord(status: SessionStatus): string {
  return status === "blocked" ? NEEDS_YOU : status;
}

export function statusDescription(status: SessionStatus, exitCode?: number): string {
  switch (status) {
    case "working":
      return "Working";
    case "blocked":
      return NEEDS_YOU;
    case "done":
      return "Done — focus the pane to acknowledge (it then turns idle)";
    case "idle":
      return "Idle — done and seen";
    case "exited":
      if (exitCode === undefined) return "Process exited (code unknown)";
      return exitCode === 0 ? "Process exited cleanly (code 0)" : `Process exited with an error (code ${exitCode})`;
  }
}

export function needsCloseConfirm(status: SessionStatus): boolean {
  return status === "working" || status === "blocked" || status === "done";
}

// Copy for the pane-close confirmation, shared by useConfirmedPaneClose so the
// wording can't drift from what each status actually loses on close.
export function closeConfirmCopy(status: SessionStatus): { title: string; description: string } {
  switch (status) {
    case "working":
      return { title: "Close running session?", description: "The agent is still working. Closing will terminate it." };
    case "blocked":
      return { title: "Close running session?", description: "The agent needs you. Closing will terminate it." };
    case "done":
      return {
        title: "Close finished session?",
        description: "The agent has finished, but its output may still be useful. Closing the pane discards it.",
      };
    default:
      return { title: "Close running session?", description: "The agent process will be terminated." };
  }
}

// Single source of truth for "what color represents this status" — consumed by
// StatusDot's inline glow and anywhere else (e.g. NotificationCenter's row
// accent bar) that needs the raw color rather than a status dot element.
export function statusAccentColor(status: SessionStatus): string {
  switch (status) {
    case "blocked":
      return "var(--signal-amber)";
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
// per-workspace badge, the global header pill, a sidebar group's count)
// so they can't drift into disagreeing counts.
export function countByStatus(sessions: { status: SessionStatus }[], status: SessionStatus): number {
  return sessions.filter((s) => s.status === status).length;
}

const PRIORITY: SessionStatus[] = ["blocked", "working", "done", "idle"];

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
