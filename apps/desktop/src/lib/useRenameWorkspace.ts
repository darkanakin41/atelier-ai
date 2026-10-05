import { useCallback } from "react";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

// Resolves false when the draft is blank, so callers can keep their editor open.
export function useRenameWorkspace() {
  const rename = useWorkspaces((s) => s.rename);
  return useCallback(
    async (workspace: Workspace, draft: string) => {
      const next = draft.trim();
      if (!next) return false;
      if (next !== workspace.name) await rename(workspace.id, next);
      return true;
    },
    [rename],
  );
}
