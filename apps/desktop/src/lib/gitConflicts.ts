import { invoke } from "@tauri-apps/api/core";
import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";

export type ConflictSide = "ours" | "theirs";

export type ConflictHunk = {
  id: string;
  ours: string;
  theirs: string;
};

export type ConflictFile = {
  path: string;
  resolvable: boolean;
  reason: string | null;
  hunks: ConflictHunk[];
};

export function listGitConflicts(folder: string, remoteHost?: string): Promise<ConflictFile[]> {
  const [cmd, args] = localOrRemote(remoteHost, "list_git_conflicts", "list_remote_git_conflicts", { folder });
  return invokeList<ConflictFile>(cmd, args);
}

/** Applies `side` to the hunk `hunkId` in `path`. Resolves to whether the file has no conflict markers left (and was staged). */
export function resolveGitConflictHunk(
  folder: string,
  path: string,
  hunkId: string,
  side: ConflictSide,
  remoteHost?: string,
): Promise<boolean> {
  const [cmd, args] = localOrRemote(remoteHost, "resolve_git_conflict_hunk", "resolve_remote_git_conflict_hunk", {
    folder,
    path,
    hunkId,
    side,
  });
  return invoke<boolean>(cmd, args);
}
