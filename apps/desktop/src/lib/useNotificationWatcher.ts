import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useNotifications, buildNotificationEvent } from "@/store/notifications";
import { diffTransitions, shouldNotify, type Transition } from "./notifications";
import { collectLeaves } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";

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

  useEffect(() => {
    let disposed = false;
    let unfocus: (() => void) | undefined;
    getCurrentWindow()
      .onFocusChanged(({ payload }) => { focusedRef.current = payload; })
      .then((fn) => { disposed ? fn() : (unfocus = fn); })
      .catch(() => {});

    const unsub = useWorkspaces.subscribe((s) => s.layouts, (layouts, prevLayouts) => {
      const transitions = diffTransitions(prevLayouts, layouts);
      if (transitions.length === 0) return;
      const state = useWorkspaces.getState();
      const { notifications } = useSettings.getState();
      const focused = focusedRef.current;
      const focusedSessionId = layouts[state.activeId ?? ""]?.activeSessionId;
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
        // the user has toasts/system/sound suppressed below.
        useNotifications.getState().push(
          buildNotificationEvent({ type: t.status, workspaceId: t.workspaceId, paneId: t.sessionId, workspaceName, label, status }),
        );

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
    });

    return () => { disposed = true; unsub(); unfocus?.(); };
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
