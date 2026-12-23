import type { GitWorktreeInfo } from "@/lib/gitRepoInfo";
import { collectLiveSessionTargets } from "@/lib/liveSessions";
import { collectLeaves } from "@/lib/paneTree";
import { isFolderWithin, isSameFolderPath, repoRootOf } from "@/lib/worktreePath";
import type { Session, WorkspaceLayout } from "@/lib/workspaceTypes";
import type { Workspace } from "@/store/workspaces";

function isRunning(session: Session): boolean {
  return session.status === "working" || session.status === "blocked";
}

// Quitting or restarting the app terminates these, so both ask first.
export function hasRunningAgents(layouts: Record<string, WorkspaceLayout>): boolean {
  return Object.values(layouts).some((l) => collectLeaves(l.root).some((leaf) => isRunning(leaf.session)));
}

/** One git working tree, as seen from a workspace folder that may sit deeper inside it. */
export type GitCheckout = {
  folder: string;
  remoteHost?: string;
  /** GitRepoInfo.repoPrefix */
  repoPrefix: string;
  /** GitRepoInfo.worktrees: the repo's other checkouts. */
  worktrees: GitWorktreeInfo[];
};

/** The workspace of each running agent whose files a checkout or cherry-pick would change, whichever workspace it was started from. */
export function runningAgentsInCheckout(
  { folder, remoteHost, repoPrefix, worktrees }: GitCheckout,
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
): Workspace[] {
  const root = repoRootOf(folder, repoPrefix);
  // A linked worktree can sit inside the main checkout, yet has its own files.
  const nested = worktrees.map((w) => w.path).filter((path) => isFolderWithin(path, root) && !isSameFolderPath(path, root));
  const isAffected = (path: string) => isFolderWithin(path, root) && !nested.some((worktree) => isFolderWithin(path, worktree));
  return collectLiveSessionTargets(workspaces, layouts)
    .filter(({ workspace, session }) => {
      const folders = [workspace.folder, ...(workspace.folders ?? []), ...(session.liveCwd ? [session.liveCwd] : [])];
      return isRunning(session) && workspace.remoteHost === remoteHost && folders.some(isAffected);
    })
    .map(({ workspace }) => workspace);
}
