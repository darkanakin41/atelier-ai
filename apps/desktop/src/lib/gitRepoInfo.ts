import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GitWorktreeInfo = { path: string; branch: string | null; isMain: boolean };

export type GitRepoInfo = {
  isRepo: boolean;
  branch: string | null;
  dirtyCount: number;
  worktrees: GitWorktreeInfo[];
  repoPrefix: string;
  /** The folder is in a linked worktree, not in the main one. */
  isLinked?: boolean;
};

export function readGitRepoInfo(folder: string, remoteHost?: string): Promise<GitRepoInfo> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_repo_info", "read_remote_git_repo_info", { folder });
  return invoke<GitRepoInfo>(cmd, args);
}

export function readGitStatus(folder: string, remoteHost?: string): Promise<Record<string, string>> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_status", "read_remote_git_status", { folder });
  return invoke<Record<string, string>>(cmd, args);
}

// An entry equal to the prefix is the folder itself (remote porcelain reports a
// wholly untracked folder that way) and has no file to badge.
export function folderRelativeStatus(status: Record<string, string> | null | undefined, repoPrefix: string): Record<string, string> {
  if (!status) return {};
  if (!repoPrefix) return status;
  return Object.fromEntries(
    Object.entries(status)
      .filter(([path]) => path.startsWith(repoPrefix) && path.length > repoPrefix.length)
      .map(([path, code]) => [path.slice(repoPrefix.length), code]),
  );
}

// How many folders deep a `repoPrefix` ("" or "sub/dir/") sits in the repo.
export function repoPrefixDepth(repoPrefix: string): number {
  return repoPrefix.split("/").filter(Boolean).length;
}

// Diff paths are repo-root relative, but the diff is scoped to `folder`, so
// each one starts with `folder`'s `repoPrefix` ("" or "sub/dir/").
export function diffPathToFilePath(folder: string, repoPath: string, repoPrefix: string): string {
  return `${folder.replace(/[\\/]+$/, "")}/${repoPath.slice(repoPrefix.length)}`;
}
