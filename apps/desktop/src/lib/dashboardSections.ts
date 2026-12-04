import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Project } from "@/store/projects";
import type { SessionAttention } from "@/lib/workspaceTypes";
import { collectLeaves } from "@/lib/paneTree";
import { aggregateStatus, type SessionStatus } from "@/lib/sessionStatus";

function leavesOf(workspaceId: string, layouts: Record<string, WorkspaceLayout>) {
  return collectLeaves(layouts[workspaceId]?.root ?? null);
}

export type BlockedSessionRow = {
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  projectName: string;
  sessionName: string;
  host?: string;
  attention?: SessionAttention;
  waitingMs: number;
};

// Every blocked session across every workspace, in workspace/leaf order — the
// data behind the Dashboard's "Needs you" band. Mirrors the tree-walk
// countByStatus/collectBlockedQueue already use elsewhere, but keeps the
// workspace/project/session labels a Dashboard row needs to render.
export function collectBlockedRows(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  projectNameById: Map<string, string>,
  now = Date.now(),
): BlockedSessionRow[] {
  const rows: BlockedSessionRow[] = [];
  for (const ws of workspaces) {
    const leaves = leavesOf(ws.id, layouts);
    for (const leaf of leaves) {
      if (leaf.session.status !== "blocked") continue;
      const attention = leaf.session.attention;
      rows.push({
        workspaceId: ws.id,
        sessionId: leaf.session.sessionId,
        workspaceName: ws.name,
        projectName: projectNameById.get(ws.projectId) ?? "Unknown project",
        sessionName: leaf.session.name ?? "Session",
        host: ws.remoteHost,
        attention,
        waitingMs: attention ? Math.max(0, now - attention.capturedAt) : 0,
      });
    }
  }
  return rows;
}

// Compact "how long has this been waiting" label for the "Needs you" band —
// deliberately terse ("6m", "2h") so it fits one row, unlike formatRelativeTime's
// "6m ago".
export function formatWaitingMs(ms: number): string {
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export type RunningWorkspaceRow = { workspace: Workspace; sessionCount: number; status: SessionStatus };

// Open workspaces with at least one non-exited pane, most-recently-active
// first — the Dashboard's "Running now" band. A workspace whose only panes
// have exited doesn't count as running (it belongs in "Pick up where you left
// off" instead, via collectRecentWorkspaces), and a blocked workspace is
// excluded here too since "Needs you" already surfaces it — otherwise the
// same workspace would render under two bands with two different labels.
export function collectRunningWorkspaces(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
): RunningWorkspaceRow[] {
  return workspaces
    .flatMap((workspace) => {
      const leaves = leavesOf(workspace.id, layouts);
      const liveLeaves = leaves.filter((l) => l.session.status !== "exited");
      if (liveLeaves.length === 0) return [];
      const status = aggregateStatus(leaves.map((l) => l.session));
      if (status === "blocked") return [];
      return [{ workspace, sessionCount: liveLeaves.length, status }];
    })
    .sort((a, b) => (b.workspace.lastOpenedAt ?? 0) - (a.workspace.lastOpenedAt ?? 0));
}

// Workspaces with no live (non-exited) pane right now, most-recently-opened
// first, capped to `limit` — the Dashboard's "Pick up where you left off"
// band. A blocked workspace is excluded here too, for the same
// no-double-listing reason as collectRunningWorkspaces.
export function collectRecentWorkspaces(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  limit: number,
): Workspace[] {
  return workspaces
    .filter((workspace) => leavesOf(workspace.id, layouts).every((l) => l.session.status === "exited"))
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .slice(0, limit);
}

// Projects sorted by the most recent activity among their workspaces —
// falling back to the project's own creation time only when it has no
// workspaces at all. A project whose workspaces have never been opened still
// counts as at least as active as its own createdAt (folded into the same
// max), so a freshly created project doesn't rank below an old, empty one.
export function sortProjectsByActivity(projects: Project[], workspaces: Workspace[]): Project[] {
  const lastActivityByProject = new Map<string, number>();
  for (const ws of workspaces) {
    const current = lastActivityByProject.get(ws.projectId) ?? 0;
    lastActivityByProject.set(ws.projectId, Math.max(current, ws.lastOpenedAt ?? 0));
  }
  return [...projects].sort((a, b) => {
    const aActivity = Math.max(lastActivityByProject.get(a.id) ?? 0, a.createdAt);
    const bActivity = Math.max(lastActivityByProject.get(b.id) ?? 0, b.createdAt);
    return bActivity - aActivity;
  });
}
