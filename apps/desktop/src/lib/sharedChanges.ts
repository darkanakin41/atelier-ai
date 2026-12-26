import { invoke } from "@tauri-apps/api/core";
import { hasLiveAgentSession } from "@/lib/liveSessions";
import { localOrRemote } from "@/lib/workspaceIpc";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";

/** A file that both worktrees changed. Paths are repo-root relative, and differ when one side renamed it. */
export type SharedFile = { leftPath: string; rightPath: string; overlaps: boolean };

export type SharedChanges = { leftBranch: string | null; rightBranch: string | null; files: SharedFile[] };

/** Two folders on one machine, in a fixed order, so that a pair has one key from both of its sides. */
export type FolderPair = { key: string; left: string; right: string; host?: string };

export type WorkspacePair = { left: Workspace; right: Workspace; folders: FolderPair };

/** A shared file, seen from one of its two workspaces. */
export type SharedFileView = {
  pair: FolderPair;
  file: SharedFile;
  path: string;
  folder: string;
  otherName: string;
  otherPath: string;
  otherFolder: string;
  otherBranch: string | null;
};

/** Null when the folders are not two worktrees of one repository with a common history. */
export function readSharedChanges({ left, right, host }: FolderPair): Promise<SharedChanges | null> {
  const [cmd, args] = localOrRemote(host, "read_shared_changes", "read_remote_shared_changes", { left, right });
  return invoke<SharedChanges | null>(cmd, args);
}

export function folderPair(a: string, b: string, host?: string): FolderPair {
  const [left, right] = a < b ? [a, b] : [b, a];
  return { key: JSON.stringify([host ?? "", left, right]), left, right, host };
}

export function sharedFileId(file: SharedFile): string {
  return JSON.stringify([file.leftPath, file.rightPath]);
}

export function liveAgentWorkspaces(workspaces: Workspace[], layouts: Record<string, WorkspaceLayout>): Workspace[] {
  return workspaces.filter((workspace) => hasLiveAgentSession(workspace.id, layouts));
}

// Two agents in one folder make one set of changes, so nothing tells who changed what.
function canShareFiles(own: Workspace, ownFolder: string, other: Workspace): boolean {
  return (
    own.id !== other.id &&
    own.projectId === other.projectId &&
    own.remoteHost === other.remoteHost &&
    ownFolder !== other.folder
  );
}

export function agentPairs(live: Workspace[]): WorkspacePair[] {
  return live.flatMap((left, index) =>
    live
      .slice(index + 1)
      .filter((right) => canShareFiles(left, left.folder, right))
      .map((right) => ({ left, right, folders: folderPair(left.folder, right.folder, left.remoteHost) })),
  );
}

/** The pairs of one workspace, whose `folder` on screen may be another of its roots. */
export function partnersOf(live: Workspace[], workspaceId: string, folder: string): { other: Workspace; folders: FolderPair }[] {
  const own = live.find((workspace) => workspace.id === workspaceId);
  if (!own) return [];
  return live
    .filter((other) => canShareFiles(own, folder, other))
    .map((other) => ({ other, folders: folderPair(folder, other.folder, own.remoteHost) }));
}

export function withoutIgnored(files: SharedFile[], ignored: string[] = []): SharedFile[] {
  return files.filter((file) => !ignored.includes(sharedFileId(file)));
}

export function viewFrom(folder: string, pair: FolderPair, changes: SharedChanges, file: SharedFile, otherName: string): SharedFileView {
  const isLeft = pair.left === folder;
  return {
    pair,
    file,
    folder,
    otherName,
    path: isLeft ? file.leftPath : file.rightPath,
    otherPath: isLeft ? file.rightPath : file.leftPath,
    otherFolder: isLeft ? pair.right : pair.left,
    otherBranch: isLeft ? changes.rightBranch : changes.leftBranch,
  };
}
