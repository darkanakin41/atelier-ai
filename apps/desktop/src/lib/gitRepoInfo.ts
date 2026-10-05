import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GitWorktreeInfo = { path: string; branch: string | null; isMain: boolean };

export type GitRepoInfo = {
  isRepo: boolean;
  branch: string | null;
  dirtyCount: number;
  worktrees: GitWorktreeInfo[];
};

export function readGitRepoInfo(folder: string, remoteHost?: string): Promise<GitRepoInfo> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_repo_info", "read_remote_git_repo_info", { folder });
  return invoke<GitRepoInfo>(cmd, args);
}

export function readGitStatus(folder: string, remoteHost?: string): Promise<Record<string, string>> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_status", "read_remote_git_status", { folder });
  return invoke<Record<string, string>>(cmd, args);
}

/** Fetches once per `folder`/`remoteHost` pair (re-fetches when either
 * changes); `undefined` folder skips the fetch entirely. `null` means
 * "no result yet" — a caller like GitRepoBadge already renders nothing for
 * a non-repo folder, so no separate loading state is needed. */
export function useGitRepoInfo(folder: string | undefined, remoteHost?: string): GitRepoInfo | null {
  const [info, setInfo] = useState<GitRepoInfo | null>(null);
  useEffect(() => {
    setInfo(null);
    if (!folder) return;
    let cancelled = false;
    readGitRepoInfo(folder, remoteHost)
      .then((result) => {
        if (!cancelled) setInfo(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [folder, remoteHost]);
  return info;
}
