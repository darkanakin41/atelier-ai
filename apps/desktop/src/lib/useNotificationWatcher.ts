import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { useWorkspaces } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useNotifications } from "@/store/notifications";
import { diffTransitions, shouldNotify, type Transition } from "./notifications";
import { collectLeaves } from "@/lib/paneTree";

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

    const unsub = useWorkspaces.subscribe((state, prev) => {
      const transitions = diffTransitions(prev.layouts, state.layouts);
      if (transitions.length === 0) return;
      const { notifications } = useSettings.getState();
      const focused = focusedRef.current;
      const focusedSessionId = state.layouts[state.activeId ?? ""]?.activeSessionId;
      for (const t of transitions) {
        const { title, body } = buildMessage(t, state);
        useNotifications.getState().push({ type: t.status, workspaceId: t.workspaceId, paneId: t.sessionId, message: body });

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

function buildMessage(t: Transition, state: ReturnType<typeof useWorkspaces.getState>) {
  const ws = state.workspaces.find((w) => w.id === t.workspaceId);
  const sessions = collectLeaves(state.layouts[t.workspaceId]?.root ?? null).map((l) => l.session);
  const idx = sessions.findIndex((s) => s.sessionId === t.sessionId);
  const session = sessions[idx];
  const label = session?.name ?? (sessions.length > 1 ? `#${String(idx + 1).padStart(2, "0")}` : "");
  const title = ws?.name ?? "Workspace";
  const what = t.status === "blocked" ? "Needs your input" : "Finished";
  const body = label ? `${label} — ${what}` : what;
  return { title, body };
}
