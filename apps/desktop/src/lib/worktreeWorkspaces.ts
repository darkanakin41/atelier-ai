import { collectLeaves } from "@/lib/paneTree";
import { runningAgentsInCheckout } from "@/lib/runningAgents";
import { workspaceRoots } from "@/lib/workspaceRoots";
import { isFolderWithin } from "@/lib/worktreePath";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { discardClosedPane, useClosedPanes } from "@/store/closedPanes";
import { useSessionStats } from "@/store/sessionStats";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

/** A worktree on a machine. `names` are the paths it goes by. */
export type WorktreePlace = { names: string[]; remoteHost?: string };

type OpenPane = { workspaceId: string; sessionId: string };

const isInside = ({ names }: WorktreePlace, path: string) => names.some((name) => isFolderWithin(path, name));

export function hasBusyAgent(place: WorktreePlace, workspaces: Workspace[], layouts: Record<string, WorkspaceLayout>): boolean {
  return place.names.some(
    (folder) => runningAgentsInCheckout({ folder, remoteHost: place.remoteHost, repoPrefix: "", worktrees: [] }, workspaces, layouts).length > 0,
  );
}

/** Panes start in the first folder of their workspace, and can move into the worktree from another one. */
export function panesInWorktree(place: WorktreePlace, workspaces: Workspace[], layouts: Record<string, WorkspaceLayout>): OpenPane[] {
  return workspaces
    .filter((workspace) => workspace.remoteHost === place.remoteHost)
    .flatMap((workspace) =>
      collectLeaves(layouts[workspace.id]?.root ?? null)
        .map((leaf) => leaf.session)
        .filter((session) => isInside(place, workspace.folder) || (!!session.liveCwd && isInside(place, session.liveCwd)))
        .map((session) => ({ workspaceId: workspace.id, sessionId: session.sessionId })),
    );
}

/** Keeps the panes in the reopen list, for when the folder turns out to stay. */
export function closePanesInWorktree(place: WorktreePlace): void {
  const { workspaces, layouts, closeSession } = useWorkspaces.getState();
  for (const { workspaceId, sessionId } of panesInWorktree(place, workspaces, layouts)) {
    const session = collectLeaves(layouts[workspaceId].root).find((leaf) => leaf.session.sessionId === sessionId)?.session;
    closeSession(workspaceId, sessionId);
    if (session?.claudeSessionId) useSessionStats.getState().forget(session.claudeSessionId);
  }
}

/** Removes the workspaces of a folder that is gone. One that has other folders keeps those. */
export async function forgetWorktree(place: WorktreePlace): Promise<void> {
  const { workspaces, remove, keepFolders } = useWorkspaces.getState();
  for (const workspace of workspaces.filter((w) => w.remoteHost === place.remoteHost)) {
    const roots = workspaceRoots(workspace);
    const kept = roots.filter((root) => !isInside(place, root));
    if (kept.length === roots.length) continue;
    if (kept.length === 0) await remove(workspace.id);
    else {
      if (kept[0] !== workspace.folder) useClosedPanes.getState().dropWorkspace(workspace.id);
      await keepFolders(workspace.id, kept);
    }
  }
}

/** The panes closed for a folder that is gone cannot be reopened. */
export function dropClosedPanes(panes: OpenPane[]): void {
  for (const { sessionId } of panes) {
    const closed = useClosedPanes.getState().take(sessionId);
    if (closed) discardClosedPane(closed);
  }
}
