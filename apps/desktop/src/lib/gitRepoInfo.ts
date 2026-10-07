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

// How many folders deep a `repoPrefix` ("" or "sub/dir/") sits in the repo.
export function repoPrefixDepth(repoPrefix: string): number {
  return repoPrefix.split("/").filter(Boolean).length;
}

// Diff paths are repo-root relative; `repoPrefix` ("" or "sub/dir/") locates
// `folder` inside the repo. A local diff covers the whole repo, so paths
// outside `folder` resolve by trimming its trailing segments.
export function diffPathToFilePath(folder: string, repoPath: string, repoPrefix: string): string {
  let base = folder.replace(/[\\/]+$/, "");
  if (repoPath.startsWith(repoPrefix)) return `${base}/${repoPath.slice(repoPrefix.length)}`;
  const depth = repoPrefixDepth(repoPrefix);
  for (let i = 0; i < depth; i++) {
    const idx = Math.max(base.lastIndexOf("/"), base.lastIndexOf("\\"));
    if (idx < 0) break;
    base = base.slice(0, idx);
  }
  return `${base}/${repoPath}`;
}
