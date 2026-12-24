import { useEffect } from "react";
import { toast } from "sonner";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useNotifications, buildNotificationEvent } from "@/store/notifications";
import { useAnnouncer } from "@/store/announcer";
import { diffTransitions, forEachChangedSession, notificationStatusWord, shouldNotify, type Transition } from "./notifications";
import { collectLeaves } from "@/lib/paneTree";
import { jumpAndFocusSession } from "@/lib/jumpAndFocusSession";
import type { Session } from "@/lib/workspaceTypes";
import { useWindowFocusChanged } from "@/lib/useWindowFocusChanged";

function beep() {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 660;
    gain.gain.value = 0.05;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    osc.onended = () => ctx.close();
  } catch {
    // no audio device / not allowed — ignore
  }
}

async function systemNotify(title: string, body: string) {
  let granted = await isPermissionGranted();
  if (!granted) granted = (await requestPermission()) === "granted";
  if (granted) sendNotification({ title, body });
}

export function useNotificationWatcher() {
  // Written to useWorkspaces (not a local ref) so applySessionEvent's
  // per-pane unread gate and shouldNotify below consult the exact same
  // value — previously each tracked its own copy, which is what let them
  // disagree on a transition happening while the window is blurred (#405).
  useWindowFocusChanged((focused) => { useWorkspaces.getState().setWindowFocused(focused); });

  useEffect(() => {
    const unsub = useWorkspaces.subscribe((s) => s.layouts, (layouts, prevLayouts) => {
      // A session's `unread` can clear without any status transition at all —
      // e.g. opening its workspace directly rather than through the bell (see
      // workspaces.ts's open()/clearSessionsUnread). Keep the notification log
      // in sync with that any time it happens, not just on markRead/markAllRead.
      forEachChangedSession(prevLayouts, layouts, (workspaceId, session, prevSession) => {
        if (prevSession?.unread && !session.unread) {
          useNotifications.getState().markSessionRead(workspaceId, session.sessionId);
        }
      });

      const transitions = diffTransitions(prevLayouts, layouts);
      if (transitions.length === 0) return;
      const state = useWorkspaces.getState();
      const { notifications } = useSettings.getState();
      const focused = state.windowFocused;
      const focusedSessionId = layouts[state.activeId ?? ""]?.activeSessionId;
      // Collected across the whole batch rather than announced one-by-one:
      // several transitions can land in the same store update (that's what
      // diffTransitions returning an array means), and calling announce()
      // per transition would have React commit only the last one, silently
      // dropping the rest from the live region.
      const announcements: string[] = [];
      for (const t of transitions) {
        const ws = state.workspaces.find((w) => w.id === t.workspaceId);
        // Mute is a deliberate full-silence gate: it skips the workspace
        // entirely (notification-center log included) before any of the
        // "stays ungated" logging below runs. The skip is intentional — don't
        // "restore" logging for muted workspaces.
        if (ws?.muted) continue;

        const sessions = collectLeaves(state.layouts[t.workspaceId]?.root ?? null).map((l) => l.session);
        const session = sessions.find((s) => s.sessionId === t.sessionId);
        // Same full-silence gate as workspace mute, one level down — independent
        // of workspace mute, checked in sequence.
        if (session?.muted) continue;

        const { title, body, workspaceName, label, status } = buildMessage(t, ws, sessions);
        // The notification-center log is a persistent record of every trigger
        // transition — it must stay ungated so it can't fall behind, even when
        // the user has toasts/system/sound suppressed below. `read` mirrors
        // session.unread at push time (applySessionEvent already decided it,
        // using the same windowFocused this watcher reads below — #405): a
        // transition on the truly-focused pane (window focused too) is born
        // read, since nothing would ever flip it and it must not resurrect the
        // next time this session goes unread for an unrelated later transition
        // (isEventUnread's event.read floor can only ever force READ, never
        // unread). A transition on that same pane while the window is blurred
        // is born unread instead, matching shouldNotify's own system-notify
        // decision for exactly that case.
        useNotifications.getState().push({
          ...buildNotificationEvent({ type: t.status, workspaceId: t.workspaceId, paneId: t.sessionId, workspaceName, label, status }),
          read: !session?.unread,
        });

        const decision = shouldNotify(
          t.status,
          t.sessionId,
          t.workspaceId === state.activeId,
          focusedSessionId,
          focused,
          notifications,
        );
        // Toasts have their own live region. Without one, a screen-reader user
        // still needs to hear it, also when shouldNotify silences everything.
        // The active workspace's pane toasts a failed exit itself (WorkspacePaneLayer).
        const paneToasts = t.status === "exited" && t.workspaceId === state.activeId && session?.exitCode !== 0;
        if (!decision.toast && !paneToasts) announcements.push(`${title}: ${body}`);
        if (!decision.toast && !decision.system && !decision.sound) continue;
        if (decision.toast) {
          const { workspaceId, sessionId } = t;
          toast(title, {
            description: body,
            action: {
              label: "Jump to",
              onClick: () => { jumpAndFocusSession(workspaceId, sessionId); },
            },
          });
        }
        if (decision.system) void systemNotify(title, body);
        if (decision.sound) beep();
      }

      if (announcements.length > 0) useAnnouncer.getState().announce(announcements.join(" · "));
    });

    return () => { unsub(); };
  }, []);
}

function buildMessage(
  t: Transition,
  ws: ReturnType<typeof useWorkspaces.getState>["workspaces"][number] | undefined,
  sessions: Session[],
) {
  const idx = sessions.findIndex((s) => s.sessionId === t.sessionId);
  const session = sessions[idx];
  const label = session?.name ?? (sessions.length > 1 ? `#${String(idx + 1).padStart(2, "0")}` : "");
  const workspaceName = ws?.name ?? "Workspace";
  const status = notificationStatusWord(t.status);
  const title = workspaceName;
  const body = label ? `${label} — ${status}` : status;
  return { title, body, workspaceName, label, status };
}
