import { useEffect } from "react";
import { useWorkspaces } from "@/store/workspaces";
import { findLeafByPtyId } from "@/lib/paneTree";
import tauriTransport from "@/lib/SessionManager";

// Mirrors globalStatusListener.ts: a workspace's pane tree (and with it every
// SessionPane/usePtySession subscription) is fully unmounted the moment it's
// backgrounded (see App.tsx), so a session that exits while its workspace
// isn't active would otherwise never reach applySessionEvent — the store's
// status would stay stale and diffTransitions would never see the "exited"
// transition. Mounted once from App.tsx, independent of which workspace is
// active, so exit status is always recorded — additive to (not a replacement
// for) usePtySession's own onExit handler, which still drives pane-local UI
// (the inline "[process exited]" xterm line, the PATH-hint toast) while
// mounted.
function startGlobalExitListener(): () => void {
  return tauriTransport.onExit((id, code) => {
    const target = findLeafByPtyId(useWorkspaces.getState().layouts, id);
    if (!target) return;
    useWorkspaces.getState().applySessionEvent(target.workspaceId, target.sessionId, "exited", code ?? undefined);
  });
}

export function useGlobalExitListener() {
  useEffect(() => startGlobalExitListener(), []);
}
