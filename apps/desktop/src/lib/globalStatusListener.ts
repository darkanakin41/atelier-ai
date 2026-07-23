import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useWorkspaces } from "@/store/workspaces";
import { findLeafByPtyId } from "@/lib/paneTree";
import { applyStatusEvent } from "@/lib/statusEventCorrelation";
import { pushStatusEventToBackend } from "@/lib/statusEventBackendPush";

type StatusPayload = { id: string; event: string; toolName?: string; toolTarget?: string };

// A pane's Terminal/usePtySession unmounts the moment its workspace is
// backgrounded (see App.tsx), which tears down that pane's own status-event
// subscription — but Claude's hooks keep writing to the still-running PTY's
// status file regardless of whether anything's listening. Without a
// listener alive for the app's whole lifetime, those transitions (done,
// blocked) are silently dropped rather than delayed: Tauri events aren't
// queued for a later subscriber. Mounted once from App.tsx, independent of
// which workspace is active, so the store's session status always reflects
// reality — this is additive to (not a replacement for) usePtySession's own
// subscription, which still drives pane-local UI (PermissionGate detail,
// onFirstSubmit) while mounted.
function startGlobalStatusListener(): () => void {
  let unlisten: (() => void) | undefined;
  let disposed = false;

  listen<StatusPayload>("status-event", (e) => {
    const { id, event, toolName, toolTarget } = e.payload;
    // Runs regardless of pane mount state — this listener is the one place
    // alive for the whole app lifetime, so it's also the right place to
    // forward to the backend (a backgrounded pane's own usePtySession
    // subscription is already torn down by the time its status keeps changing).
    void pushStatusEventToBackend(id, event, { toolName, toolTarget });
    const sessionEvent = applyStatusEvent(id, event, { toolName, toolTarget });
    if (!sessionEvent) return;
    const target = findLeafByPtyId(useWorkspaces.getState().layouts, id);
    if (!target) return;
    useWorkspaces.getState().applySessionEvent(target.workspaceId, target.sessionId, sessionEvent);
  }).then((fn) => {
    if (disposed) {
      fn();
      return;
    }
    unlisten = fn;
  });

  return () => {
    disposed = true;
    unlisten?.();
  };
}

export function useGlobalStatusListener() {
  useEffect(() => startGlobalStatusListener(), []);
}
