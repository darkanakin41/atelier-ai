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
  // Rollup for the group header: blocked sessions first, then workspaces with a
  // working session. Emitted as data (not a formatted string) so both the
  // sidebar header and any future consumer stay in agreement.
  blockedCount: number;
  workingCount: number;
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

function groupRecency(group: WorkspaceGroup): number {
  return group.workspaces.reduce((latest, ws) => Math.max(latest, ws.lastOpenedAt ?? 0), 0);
}

// Attention first, then recency, then name: a project holding a blocked
// session must outrank an idle-but-recent one, while two quiet projects fall
// back to whichever was opened last.
function groupRank(group: WorkspaceGroup): number {
  if (group.blockedCount > 0) return 0;
  if (group.workingCount > 0) return 1;
  return 2;
}

// Buckets workspaces for the sidebar by their (mandatory) project. Pinned
// workspaces float to their own list, exempt from grouping. Leaf lists keep
// the existing sortWorkspaces order; groups sort by attention, then recency,
// then project name.
export function groupWorkspaces(
  workspaces: Workspace[],
  projects: Project[],
  statusOf: (ws: Workspace) => SessionStatus,
  blockedCountOf: (ws: Workspace) => number = (ws) => (statusOf(ws) === "blocked" ? 1 : 0),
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
      const bucket = buckets.get(projectId) ?? [];
      return {
        kind: "project" as const,
        key: projectId,
        label: project?.name ?? "Unknown project",
        host: project?.host,
        workspaces: sortWorkspaces(bucket, statusOf),
        blockedCount: bucket.reduce((sum, ws) => sum + blockedCountOf(ws), 0),
        workingCount: bucket.filter((ws) => statusOf(ws) === "working").length,
      };
    })
    .sort(
      (a, b) =>
        groupRank(a) - groupRank(b) ||
        groupRecency(b) - groupRecency(a) ||
        a.label.localeCompare(b.label),
    );

  return { pinned, groups };
}

// "2 blocked · 1 running" for a group header; empty when the project is quiet.
export function groupRollup(group: Pick<WorkspaceGroup, "blockedCount" | "workingCount">): string {
  const parts: string[] = [];
  if (group.blockedCount > 0) parts.push(`${group.blockedCount} blocked`);
  if (group.workingCount > 0) parts.push(`${group.workingCount} running`);
  return parts.join(" · ");
}
