import { useWorkspaces } from "@/store/workspaces";
import { findLeaf } from "@/lib/paneTree";
import { focusPaneOnceUncovered } from "@/lib/paneFocusRegistry";

export function jumpAndFocusSession(workspaceId: string, sessionId: string): boolean {
  const { layouts, jumpToSession } = useWorkspaces.getState();
  if (!findLeaf(layouts[workspaceId]?.root ?? null, sessionId)) return false;
  jumpToSession(workspaceId, sessionId);
  focusPaneOnceUncovered(sessionId);
  return true;
}
