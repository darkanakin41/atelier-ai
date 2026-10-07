import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Project } from "@/store/projects";
import { aggregateStatus } from "@/lib/sessionStatus";
import { collectLeaves } from "@/lib/paneTree";
import { groupWorkspaces } from "@/lib/workspaceGroups";

// The rows the expanded sidebar shows, top to bottom: pinned first, then each
// project group, skipping groups the user collapsed.
export function sidebarWorkspaceOrder(
  workspaces: Workspace[],
  projects: Project[],
  layouts: Record<string, WorkspaceLayout | undefined>,
  collapsedGroups: readonly string[],
): Workspace[] {
  const statusOf = (ws: Workspace) => aggregateStatus(collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session));
  const { pinned, groups } = groupWorkspaces(workspaces, projects, statusOf);
  const collapsed = new Set(collapsedGroups);
  return [...pinned, ...groups.filter((g) => !collapsed.has(g.key)).flatMap((g) => g.workspaces)];
}

export function mruWorkspaceOrder(workspaces: Workspace[], activeId: string | undefined): string[] {
  const byRecency = [...workspaces].sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).map((w) => w.id);
  if (!activeId || !byRecency.includes(activeId)) return byRecency;
  return [activeId, ...byRecency.filter((id) => id !== activeId)];
}
