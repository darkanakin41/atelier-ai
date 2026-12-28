import { useMemo } from "react";
import { checkRequestFor } from "@/lib/projectCheck";
import { useProjects } from "@/store/projects";
import { useWorkspaces } from "@/store/workspaces";

/** What the check of a workspace would run, null when its project has none. */
export function useWorkspaceCheck(workspaceId: string) {
  const workspace = useWorkspaces((s) => s.workspaces.find((w) => w.id === workspaceId));
  const project = useProjects((s) => s.projects.find((p) => p.id === workspace?.projectId));
  const request = useMemo(() => (workspace && project ? checkRequestFor(workspace, project) : null), [workspace, project]);
  return { workspace, project, request };
}
