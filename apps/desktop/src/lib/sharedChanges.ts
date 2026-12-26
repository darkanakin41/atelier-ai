import { invoke } from "@tauri-apps/api/core";
import { collectLiveSessionTargets, type LiveSessionTarget } from "@/lib/liveSessions";
import { localOrRemote } from "@/lib/workspaceIpc";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";

/** A file that both worktrees changed. Paths are repo-root relative, and differ when one side renamed it. */
export type SharedFile = { leftPath: string; rightPath: string; overlaps: boolean };

/** `base` is the commit that both sides are compared with. */
export type SharedChanges = { base: string; leftBranch: string | null; rightBranch: string | null; files: SharedFile[] };

/** Two folders on one machine, in a fixed order, so that a pair has one key from both of its sides. */
export type FolderPair = { key: string; left: string; right: string; host?: string };

export type AgentFolder = { folder: string; projectId: string; host?: string; workspaceIds: string[]; name: string };

export type AgentPair = { left: AgentFolder; right: AgentFolder; folders: FolderPair };

/** A shared file, seen from one of its two folders. */
export type SharedFileView = {
  pair: FolderPair;
  base: string;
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

export function sharedFileId({ leftPath, rightPath, overlaps }: SharedFile): string {
  return JSON.stringify([leftPath, rightPath, overlaps]);
}

/** Whether `ids`, of files dismissed or ignored, cover this one: what was silenced without overlapping counts again once it overlaps. */
export function isSilenced(file: SharedFile, ids: string[]): boolean {
  return ids.includes(sharedFileId({ ...file, overlaps: true })) || ids.includes(sharedFileId(file));
}

/** The folders where agents run, one entry for each, with what to call it. */
export function agentFolders(workspaces: Workspace[], layouts: Record<string, WorkspaceLayout>): AgentFolder[] {
  const byFolder = new Map<string, LiveSessionTarget[]>();
  for (const target of collectLiveSessionTargets(workspaces, layouts)) {
    const { projectId, remoteHost, folder } = target.workspace;
    const key = JSON.stringify([projectId, remoteHost, folder]);
    byFolder.set(key, [...(byFolder.get(key) ?? []), target]);
  }
  return [...byFolder.values()].map((agents) => {
    const [{ workspace, session }] = agents;
    const own = new Map(agents.map((agent) => [agent.workspace.id, agent.workspace.name]));
    return {
      folder: workspace.folder,
      projectId: workspace.projectId,
      host: workspace.remoteHost,
      workspaceIds: [...own.keys()],
      name: (agents.length === 1 && session.name) || [...own.values()].join(" / "),
    };
  });
}

// Two agents in one folder make one set of changes, so nothing tells who changed what.
function canShareFiles(own: AgentFolder, ownFolder: string, other: AgentFolder): boolean {
  return own !== other && own.projectId === other.projectId && own.host === other.host && ownFolder !== other.folder;
}

export function agentPairs(folders: AgentFolder[]): AgentPair[] {
  return folders.flatMap((left, index) =>
    folders
      .slice(index + 1)
      .filter((right) => canShareFiles(left, left.folder, right))
      .map((right) => ({ left, right, folders: folderPair(left.folder, right.folder, left.host) })),
  );
}

/** The pairs of one workspace, whose `folder` on screen may be another of its roots. */
export function partnersOf(folders: AgentFolder[], workspaceId: string, folder: string): { other: AgentFolder; folders: FolderPair }[] {
  const own = folders.find((candidate) => candidate.workspaceIds.includes(workspaceId));
  if (!own) return [];
  return folders
    .filter((other) => canShareFiles(own, folder, other))
    .map((other) => ({ other, folders: folderPair(folder, other.folder, own.host) }));
}

/** The paths of files that one side renamed, from the path in `folder` to the one on the other side. */
export function renamedPaths(folder: string, pair: FolderPair, changes: SharedChanges | undefined): Map<string, string> {
  const isLeft = pair.left === folder;
  return new Map(
    (changes?.files ?? [])
      .filter((file) => file.leftPath !== file.rightPath)
      .map((file) => (isLeft ? [file.leftPath, file.rightPath] : [file.rightPath, file.leftPath])),
  );
}

export function withoutIgnored(files: SharedFile[], ignored: string[] = []): SharedFile[] {
  return files.filter((file) => !isSilenced(file, ignored));
}

export function viewFrom(folder: string, pair: FolderPair, changes: SharedChanges, file: SharedFile, otherName: string): SharedFileView {
  const isLeft = pair.left === folder;
  return {
    pair,
    base: changes.base,
    file,
    folder,
    otherName,
    path: isLeft ? file.leftPath : file.rightPath,
    otherPath: isLeft ? file.rightPath : file.leftPath,
    otherFolder: isLeft ? pair.right : pair.left,
    otherBranch: isLeft ? changes.rightBranch : changes.leftBranch,
  };
}
