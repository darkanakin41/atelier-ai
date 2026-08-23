import type { Workspace } from "@/store/workspaces";
import type { Project } from "@/store/projects";
import type { SessionStatus } from "@/lib/sessionStatus";
import { sortWorkspaces } from "@/lib/workspaceSort";

export type WorkspaceGroup = {
  kind: "project";
  key: string;
  label: string;
  host?: string;
  workspaces: Workspace[];
};

// Any legacy/unfoldered workspace has no meaningful path to derive a project
// name from. Originally used only by the one-time groupOverride/folder-heuristic
// migration in store/workspaces.ts (kept here since it's the same derivation
// this module used before projects became a real entity); also reused by
// RootSwitcher (#288) to label each root of a multi-root workspace.
export function projectLabel(folder: string): string {
  if (!folder) return "Other";
  const trimmed = folder.replace(/[/\\]+$/, "");
  const segments = trimmed.split(/[/\\]/);
  return segments[segments.length - 1] || "Other";
}

// Buckets workspaces for the sidebar by their (mandatory) project. Pinned
// workspaces float to their own list, exempt from grouping. Leaf lists keep
// the existing sortWorkspaces order; groups sort alphabetically by project
// name.
export function groupWorkspaces(
  workspaces: Workspace[],
  projects: Project[],
  statusOf: (ws: Workspace) => SessionStatus,
): { pinned: Workspace[]; groups: WorkspaceGroup[] } {
  const pinned = sortWorkspaces(
    workspaces.filter((w) => w.pinned),
    statusOf,
  );
  const rest = workspaces.filter((w) => !w.pinned);

  const buckets = new Map<string, Workspace[]>();
  for (const ws of rest) {
    const bucket = buckets.get(ws.projectId) ?? [];
    bucket.push(ws);
    buckets.set(ws.projectId, bucket);
  }

  // A project with no workspaces at all still gets a group, so a freshly
  // created project shows up in the sidebar — but a project whose only
  // workspaces are pinned must NOT: those workspaces already render in the
  // pinned section, and this project has never been actually empty. Bucket
  // keys not backed by a project (a workspace whose project was deleted)
  // still need somewhere to render too.
  const projectIdsWithAnyWorkspace = new Set(workspaces.map((w) => w.projectId));
  const emptyProjectIds = projects
    .filter((p) => !projectIdsWithAnyWorkspace.has(p.id))
    .map((p) => p.id);
  const keys = new Set([...emptyProjectIds, ...buckets.keys()]);

  const groups: WorkspaceGroup[] = [...keys]
    .map((projectId) => {
      const project = projects.find((p) => p.id === projectId);
      return {
        kind: "project" as const,
        key: projectId,
        label: project?.name ?? "Unknown project",
        host: project?.host,
        workspaces: sortWorkspaces(buckets.get(projectId) ?? [], statusOf),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  return { pinned, groups };
}
