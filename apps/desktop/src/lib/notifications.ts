import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { collectLeaves } from "@/lib/paneTree";

export type NotifyTrigger = "blocked" | "done" | "exited";

export type Transition = { workspaceId: string; sessionId: string; status: NotifyTrigger };

export type NotificationSettings = {
  enabled: boolean;
  onBlocked: boolean;
  onDone: boolean;
  toast: boolean;
  system: boolean;
  systemOnlyWhenUnfocused: boolean;
  sound: boolean;
};

const TRIGGERS: NotifyTrigger[] = ["blocked", "done", "exited"];

export function diffTransitions(
  prev: Record<string, WorkspaceLayout>,
  next: Record<string, WorkspaceLayout>,
): Transition[] {
  const out: Transition[] = [];
  for (const [workspaceId, layout] of Object.entries(next)) {
    const before = prev[workspaceId];
    // The store only ever replaces the entry for the workspace that actually
    // changed (spread-on-write), so every other workspace's layout keeps the
    // same object reference — skip it without walking its panes at all. This
    // is what makes a single-workspace event (resize tick, OSC-7 cwd report,
    // status transition) O(that workspace's panes) instead of O(all panes).
    if (before === layout) continue;
    const beforeSessions = before ? collectLeaves(before.root).map((l) => l.session) : [];
    for (const session of collectLeaves(layout.root).map((l) => l.session)) {
      const prevStatus = beforeSessions.find((s) => s.sessionId === session.sessionId)?.status;
      if (prevStatus === undefined) continue;
      if (prevStatus === session.status) continue;
      if ((TRIGGERS as string[]).includes(session.status)) {
        out.push({ workspaceId, sessionId: session.sessionId, status: session.status as NotifyTrigger });
      }
    }
  }
  return out;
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
  // Only suppress when the transitioning session is the one the user is actually
  // looking at — a different pane in the same (focused) workspace still notifies.
  if (isActiveWorkspace && windowFocused && sessionId === focusedSessionId) return none;

  // Every leaf in the ACTIVE workspace's pane tree renders its own onExit
  // handler (see WorkspacePaneLayer), which already toasts locally — with
  // exit-code awareness this generic path doesn't have (skips clean exits,
  // flags an immediate agent crash). That only duplicates the toast channel
  // for the active workspace: a backgrounded workspace has no pane mounted at
  // all, so it has no local toast to double up with and must still get this
  // one — otherwise a background exit produces nothing while the window is
  // focused, defeating the point of this trigger existing.
  const suppressDuplicatePaneToast = trigger === "exited" && isActiveWorkspace;
  const toast = !suppressDuplicatePaneToast && s.toast && windowFocused;
  const system = s.system && (s.systemOnlyWhenUnfocused ? !windowFocused : true);
  const sound = s.sound && (toast || system);
  return { toast, system, sound };
}
