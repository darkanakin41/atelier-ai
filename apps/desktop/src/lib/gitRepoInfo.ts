import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GitWorktreeInfo = { path: string; branch: string | null; isMain: boolean };

export type GitRepoInfo = {
  isRepo: boolean;
  branch: string | null;
  dirtyCount: number;
  worktrees: GitWorktreeInfo[];
  repoPrefix: string;
};

export function readGitRepoInfo(folder: string, remoteHost?: string): Promise<GitRepoInfo> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_repo_info", "read_remote_git_repo_info", { folder });
  return invoke<GitRepoInfo>(cmd, args);
}

export function readGitStatus(folder: string, remoteHost?: string): Promise<Record<string, string>> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_status", "read_remote_git_status", { folder });
  return invoke<Record<string, string>>(cmd, args);
}

// Diff paths are repo-root relative; `repoPrefix` (`git rev-parse
// --show-prefix` form: "" or "sub/dir/") maps them onto the workspace folder.
// A local diff covers the whole repo, so a path outside the folder climbs out
// with `..` rather than needing the repo root's own OS-specific spelling.
export function repoPathToFolderPath(repoPath: string, repoPrefix: string): string {
  if (repoPath.startsWith(repoPrefix)) return repoPath.slice(repoPrefix.length);
  const depth = repoPrefix.split("/").filter(Boolean).length;
  return "../".repeat(depth) + repoPath;
}
