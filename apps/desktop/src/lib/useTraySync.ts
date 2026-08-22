import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { collectLeaves } from "@/lib/paneTree";
import { collectBlockedQueue, collectSessionIds } from "@/store/workspaces";
import type { Workspace } from "@/store/workspaces";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { sessionLabel } from "@/lib/sessionLabel";

export type AttentionTraySession = { workspaceId: string; sessionId: string; label: string };

export function summarizeAttentionSessions(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
): AttentionTraySession[] {
  // Blocked sessions need input to continue; unread ones finished while the
  // user was away and haven't been looked at since — both are "this needs
  // you" states the (possibly hidden) tray is the only passive signal for.
  // Already-blocked sessions are excluded from the unread half so a session
  // never appears twice.
  const unreadIds = collectSessionIds(workspaces, layouts, (session) => !!session.unread && session.status !== "blocked");
  const ids = [...collectBlockedQueue(workspaces, layouts), ...unreadIds];
  const leavesByWorkspace = new Map(
    workspaces.map((ws) => [ws.id, collectLeaves(layouts[ws.id]?.root ?? null)]),
  );

  return ids.map(({ workspaceId, sessionId }) => {
    const workspace = workspaces.find((w) => w.id === workspaceId);
    const leaves = leavesByWorkspace.get(workspaceId) ?? [];
    const index = leaves.findIndex((l) => l.session.sessionId === sessionId);
    const session = leaves[index]?.session;
    const label = session ? sessionLabel(session, index) : "Session";
    return { workspaceId, sessionId, label: `${workspace?.name || "Workspace"} — ${label}` };
  });
}

// Keeps the tray icon/menu and taskbar badge/overlay in sync with sessions
// needing attention (see src-tauri/src/commands/tray.rs) — the tray is the
// only way back into a hidden window, so it needs its own passive signal
// instead of relying on the (invisible) main window's chip. Also wires the
// tray's per-session menu items back to jumpToSession, same as the
// toolbar's "next blocked" jump.
export function useTraySync(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  jumpToSession: (workspaceId: string, sessionId: string) => void,
) {
  const jumpRef = useRef(jumpToSession);
  useEffect(() => { jumpRef.current = jumpToSession; }, [jumpToSession]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    listen<{ workspaceId: string; sessionId: string }>("tray://focus-session", (event) => {
      jumpRef.current(event.payload.workspaceId, event.payload.sessionId);
    }).then((fn) => {
      unlisten = fn;
      // Cleanup may run before the registration promise resolves; invoke the
      // freshly-resolved unlisten immediately so no listener leaks.
      if (disposed) fn();
    });
    return () => { disposed = true; unlisten?.(); };
  }, []);

  // layouts gets a new identity on every pane mutation, including
  // high-frequency ones (pane-drag resize, live-cwd updates) that don't
  // change which sessions need attention — skip the round-trip (which
  // rebuilds the native menu and repaints the badged icon) unless the
  // actual summary changed.
  const lastSentRef = useRef<string>("");
  useEffect(() => {
    const sessions = summarizeAttentionSessions(workspaces, layouts);
    const key = JSON.stringify(sessions);
    if (key === lastSentRef.current) return;
    lastSentRef.current = key;
    void invoke("update_tray_attention_state", { sessions });
  }, [workspaces, layouts]);
}
