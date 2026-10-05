import { useCallback } from "react";
import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { useAnnouncer } from "@/store/announcer";

// Shared by every surface that offers the workspace menu's Delete item.
export function useDeleteWorkspace() {
  const remove = useWorkspaces((s) => s.remove);
  return useCallback(
    async (workspace: Workspace) => {
      await remove(workspace.id);
      useAnnouncer.getState().announce(`Workspace ${workspace.name} deleted`);
    },
    [remove],
  );
}
