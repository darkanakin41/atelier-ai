import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useNotifications, buildNotificationEvent } from "@/store/notifications";
import { useAnnouncer } from "@/store/announcer";
import { diffTransitions, forEachChangedSession, shouldNotify, type Transition } from "./notifications";
import { collectLeaves } from "@/lib/paneTree";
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
  const focusedRef = useRef(true);

  useWindowFocusChanged((focused) => { focusedRef.current = focused; });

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
      const focused = focusedRef.current;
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
        // the user has toasts/system/sound suppressed below. But a transition
        // on the focused pane never sets session.unread (see applySessionEvent),
        // so it must be born read too — isEventUnread's event.read floor can
        // only ever force an event to count as READ, never as unread, so once
        // born read:false with session.unread already false there would be
        // nothing to ever flip it (markSessionRead only reacts to an unread
        // true->false edge, which never happens here) — it would sit unread
        // forever and then resurrect the next time this session goes unread for
        // an unrelated later transition. This does mean a transition on the
        // focused pane while the OS window itself is blurred is silently not
        // badged even though shouldNotify still correctly system-notifies for
        // it (tracked as #405) — accepting that known gap is safer than
        // reintroducing the resurrection it would otherwise cause.
        useNotifications.getState().push({
          ...buildNotificationEvent({ type: t.status, workspaceId: t.workspaceId, paneId: t.sessionId, workspaceName, label, status }),
          read: !session?.unread,
        });

        // Ungated by shouldNotify below — the visual toast is suppressed while the
        // workspace is focused (the sighted user is already looking at it), but a
        // screen-reader user needs the announcement precisely then too.
        announcements.push(`${title}: ${body}`);

        const decision = shouldNotify(
          t.status,
          t.sessionId,
          t.workspaceId === state.activeId,
          focusedSessionId,
          focused,
          notifications,
        );
        if (!decision.toast && !decision.system && !decision.sound) continue;
        if (decision.toast) toast(title, { description: body });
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
  const status =
    t.status === "blocked" ? "Needs your input" : t.status === "done" ? "Finished" : "Exited";
  const title = workspaceName;
  const body = label ? `${label} — ${status}` : status;
  return { title, body, workspaceName, label, status };
}
