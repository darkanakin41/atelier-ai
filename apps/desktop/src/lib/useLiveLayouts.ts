import { useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { liveSessionSignatures } from "@/lib/liveSessions";
import { useWorkspaces, type WorkspaceLayout } from "@/store/workspaces";

/** The pane trees, renewed only when a field in `liveSessionSignatures` changes:
 * any other field of the result can be out of date. */
export function useLiveLayouts(): Record<string, WorkspaceLayout> {
  const signatures = useWorkspaces(useShallow((s) => liveSessionSignatures(s.layouts)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => useWorkspaces.getState().layouts, [signatures]);
}
