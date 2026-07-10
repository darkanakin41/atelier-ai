import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { collectLeaves } from "@/lib/paneTree";

export type NotifyTrigger = "blocked" | "done";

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

const TRIGGERS: NotifyTrigger[] = ["blocked", "done"];

export function diffTransitions(
  prev: Record<string, WorkspaceLayout>,
  next: Record<string, WorkspaceLayout>,
): Transition[] {
  const out: Transition[] = [];
  for (const [workspaceId, layout] of Object.entries(next)) {
    const before = prev[workspaceId];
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

  const toast = s.toast && windowFocused;
  const system = s.system && (s.systemOnlyWhenUnfocused ? !windowFocused : true);
  const sound = s.sound && (toast || system);
  return { toast, system, sound };
}
