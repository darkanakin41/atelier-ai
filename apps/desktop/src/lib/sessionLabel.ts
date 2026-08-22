import type { Session } from "@/lib/workspaceTypes";

// Shared "what do we call this pane when it has no custom name" mapping —
// used by SessionPane (tab labels), App's window-title effect, and the
// toolbar breadcrumb, so the three can't drift apart.
export function defaultSessionLabel(kind: Session["kind"], index: number): string {
  switch (kind) {
    case "terminal":
      return "SHELL";
    case "script":
      return "TOOL";
    case "log":
      return "LOG";
    case "file":
      return "FILE";
    default:
      return `#${String(index + 1).padStart(2, "0")}`;
  }
}

export function sessionLabel(session: Pick<Session, "kind" | "name">, index: number): string {
  return session.name ?? defaultSessionLabel(session.kind, index);
}
