import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { useWorkspaces } from "@/store/workspaces";
import { findLeafByPtyId } from "@/lib/paneTree";
import { applyStatusEvent } from "@/lib/statusEventCorrelation";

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
    // Resolved at delivery time, not dispatch time, for both callbacks — a
    // debounced "done" or a deferred backgroundActivity toggle can land after
    // the pane has moved (see the resolves-the-pane-leaf-at-emit-time test).
    const resolveTarget = () => findLeafByPtyId(useWorkspaces.getState().layouts, id);
    applyStatusEvent(id, event, { toolName, toolTarget }, {
      emit: (sessionEvent) => {
        const target = resolveTarget();
        if (!target) return;
        useWorkspaces.getState().applySessionEvent(target.workspaceId, target.sessionId, sessionEvent);
      },
      onBackgroundActivity: (source, present) => {
        const target = resolveTarget();
        if (!target) return;
        useWorkspaces.getState().setSessionBackgroundActivity(target.workspaceId, target.sessionId, source, present);
      },
      onScheduledChange: (scheduled) => {
        const target = resolveTarget();
        if (!target) return;
        useWorkspaces.getState().setSessionScheduled(target.workspaceId, target.sessionId, scheduled);
      },
    });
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
