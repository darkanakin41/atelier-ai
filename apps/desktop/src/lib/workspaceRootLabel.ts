import { basename } from "@/lib/basename";
import { useWorkspaces } from "@/store/workspaces";

/** Names a root for a message that can show after the user went to another workspace. */
export function workspaceRootLabel(workspaceId: string, root: string): string {
  const workspace = useWorkspaces.getState().workspaces.find((w) => w.id === workspaceId);
  if (!workspace) return basename(root);
  return root === workspace.folder ? workspace.name : `${workspace.name} · ${basename(root)}`;
}
