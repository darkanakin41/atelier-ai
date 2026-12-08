import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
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
// data behind the Home "Needs you" card. Mirrors the tree-walk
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

export type RunningWorkspaceRow = { workspace: Workspace; sessionCount: number; status: SessionStatus };

// Open workspaces with at least one non-exited pane and no blocked one,
// most-recently-active first: the Home "Running" card counts these, and the
// "Needs you" card counts the blocked ones apart.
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
