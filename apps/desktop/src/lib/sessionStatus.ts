export type SessionStatus = "blocked" | "working" | "done" | "idle" | "exited";

export type SessionEvent = "started" | "blocked" | "done" | "submitted" | "focused" | "exited";

export type SessionKind = "agent" | "terminal" | "watch" | "script" | "preview" | "file" | "log";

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
  if (kind === "watch") {
    return current;
  }

  switch (event) {
    case "blocked":
      return "blocked";
    case "submitted":
      return "working";
    case "done":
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
      return "var(--amber)";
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
