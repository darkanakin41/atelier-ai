import { NEEDS_YOU } from "@/lib/blockedSessionLabel";
import type { Workspace } from "@/store/workspaces";
import type { Session, WorkspaceLayout } from "@/lib/workspaceTypes";
import { collectLeaves } from "@/lib/paneTree";

export type NotifyTrigger = "blocked" | "done" | "exited";

export type Transition = { workspaceId: string; sessionId: string; status: NotifyTrigger };

export type NotificationSettings = {
  enabled: boolean;
  onBlocked: boolean;
  onDone: boolean;
  onExited: boolean;
  toast: boolean;
  system: boolean;
  systemOnlyWhenUnfocused: boolean;
  sound: boolean;
};

export const TRIGGERS: NotifyTrigger[] = ["blocked", "done", "exited"];

// Shared traversal behind both diffTransitions (status changes) and
// useNotificationWatcher's unread-clear detection (unread changes) — walks
// only the workspaces whose layout actually changed (spread-on-write means
// every other workspace keeps the same object reference, skipped without
// visiting its panes), calling back with each session's before/after state.
export function forEachChangedSession(
  prev: Record<string, WorkspaceLayout>,
  next: Record<string, WorkspaceLayout>,
  onSession: (workspaceId: string, session: Session, prevSession: Session | undefined) => void,
): void {
  for (const [workspaceId, layout] of Object.entries(next)) {
    const before = prev[workspaceId];
    if (before === layout) continue;
    const beforeSessions = before ? collectLeaves(before.root).map((l) => l.session) : [];
    for (const session of collectLeaves(layout.root).map((l) => l.session)) {
      const prevSession = beforeSessions.find((s) => s.sessionId === session.sessionId);
      onSession(workspaceId, session, prevSession);
    }
  }
}

export function diffTransitions(
  prev: Record<string, WorkspaceLayout>,
  next: Record<string, WorkspaceLayout>,
): Transition[] {
  const out: Transition[] = [];
  forEachChangedSession(prev, next, (workspaceId, session, prevSession) => {
    if (prevSession === undefined || prevSession.status === session.status) return;
    if ((TRIGGERS as string[]).includes(session.status)) {
      out.push({ workspaceId, sessionId: session.sessionId, status: session.status as NotifyTrigger });
    }
  });
  return out;
}

type Snapshot = { workspaces: Workspace[]; layouts: Record<string, WorkspaceLayout> };

function blockedSessions({ workspaces, layouts }: Snapshot): { sessionId: string; muted: boolean }[] {
  return workspaces.flatMap((ws) =>
    collectLeaves(layouts[ws.id]?.root ?? null)
      .filter(({ session }) => session.status === "blocked")
      .map(({ session }) => ({ sessionId: session.sessionId, muted: !!(ws.muted || session.muted) })),
  );
}

/** How many agents still need you, once one of them no longer does; undefined
 * when none stopped. Muted ones are left out, since they stay silent. */
export function needsYouCountAfterFall(prev: Snapshot, next: Snapshot): number | undefined {
  const now = blockedSessions(next);
  const still = new Set(now.map((s) => s.sessionId));
  const fell = blockedSessions(prev).some((s) => !s.muted && !still.has(s.sessionId));
  return fell ? now.filter((s) => !s.muted).length : undefined;
}

export function shouldNotify(
  trigger: NotifyTrigger,
  sessionId: string,
  isActiveWorkspace: boolean,
  focusedSessionId: string | undefined,
  windowFocused: boolean,
  s: NotificationSettings,
): { toast: boolean; system: boolean; sound: boolean } {
  const none = { toast: false, system: false, sound: false };
  if (!s.enabled) return none;
  if (trigger === "blocked" && !s.onBlocked) return none;
  if (trigger === "done" && !s.onDone) return none;
  if (trigger === "exited" && !s.onExited) return none;
  // Only suppress when the transitioning session is the one the user is actually
  // looking at — a different pane in the same (focused) workspace still notifies.
  if (isActiveWorkspace && windowFocused && sessionId === focusedSessionId) return none;

  // Every leaf in the ACTIVE workspace's pane tree renders its own onExit
  // handler (see WorkspacePaneLayer), which already toasts locally — with
  // exit-code awareness this generic path doesn't have (skips clean exits,
  // flags an immediate agent crash). That only duplicates the toast channel
  // for the active workspace: elsewhere the pane is not mounted or does not
  // toast, so this one must fire — otherwise a background exit produces nothing
  // while the window is focused, defeating the point of this trigger existing.
  const suppressDuplicatePaneToast = trigger === "exited" && isActiveWorkspace;
  const toast = !suppressDuplicatePaneToast && s.toast && windowFocused;
  const system = s.system && (s.systemOnlyWhenUnfocused ? !windowFocused : true);
  const sound = s.sound && (toast || system);
  return { toast, system, sound };
}

// The single word every notification surface pairs with its status dot
// (F-04: one dot + word, amber only for "needs you"). The watcher stores this
// same word at the end of an event's message, so the center can strip it and
// render the word itself rather than repeating it inside the row text.
export function notificationStatusWord(type: string): string {
  if (type === "blocked") return NEEDS_YOU;
  if (type === "done") return "Finished";
  if (type === "exited") return "Exited";
  return "Update";
}

// A row inside a workspace group doesn't need to repeat the group header's
// workspace name (F-04 / notifications finding) — strip both the name prefix
// and the trailing status word the watcher stored, leaving the pane label (or
// an empty string when the event had none).
export function notificationRowLabel(message: string, workspaceName: string, statusWord: string): string {
  const workspacePrefix = `${workspaceName} — `;
  const withoutWorkspace = message.startsWith(workspacePrefix) ? message.slice(workspacePrefix.length) : message;
  if (withoutWorkspace === statusWord) return "";
  const statusSuffix = ` — ${statusWord}`;
  return withoutWorkspace.endsWith(statusSuffix) ? withoutWorkspace.slice(0, -statusSuffix.length) : withoutWorkspace;
}
