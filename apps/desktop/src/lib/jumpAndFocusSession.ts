import { useWorkspaces } from "@/store/workspaces";
import { findLeaf } from "@/lib/paneTree";
import { focusActivePane } from "@/lib/paneFocusRegistry";

export function jumpAndFocusSession(workspaceId: string, sessionId: string): boolean {
  const { layouts, jumpToSession } = useWorkspaces.getState();
  if (!findLeaf(layouts[workspaceId]?.root ?? null, sessionId)) return false;
  jumpToSession(workspaceId, sessionId);
  focusActivePane(sessionId);
  return true;
}
