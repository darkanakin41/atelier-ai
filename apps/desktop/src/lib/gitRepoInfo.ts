import { invoke } from "@tauri-apps/api/core";

export type GitWorktreeInfo = { path: string; branch: string | null };

export type GitRepoInfo = {
  isRepo: boolean;
  branch: string | null;
  dirtyCount: number;
  worktrees: GitWorktreeInfo[];
};

export function readGitRepoInfo(folder: string): Promise<GitRepoInfo> {
  return invoke<GitRepoInfo>("read_git_repo_info", { folder });
}
