import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GitSyncStatus = { hasUpstream: boolean; ahead: number; behind: number };

export function readGitSyncStatus(folder: string, remoteHost?: string): Promise<GitSyncStatus> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_sync_status", "read_remote_git_sync_status", { folder });
  return invoke<GitSyncStatus>(cmd, args);
}

export function pushGitBranch(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "push_git_branch", "push_remote_git_branch", { folder });
  return invoke<void>(cmd, args);
}

export function pullGitBranch(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "pull_git_branch", "pull_remote_git_branch", { folder });
  return invoke<void>(cmd, args);
}

export function fetchGitRemote(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "fetch_git_remote", "fetch_remote_git_remote", { folder });
  return invoke<void>(cmd, args);
}

/** A real (non-ff-only) merge, chosen by the user after a diverged pull — may land real
 * conflicts in the index for `ConflictResolutionPanel` to resolve, rather than erroring. */
export function mergeGitBranch(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "merge_git_branch", "merge_remote_git_branch", { folder });
  return invoke<void>(cmd, args);
}

export function abortGitMerge(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "abort_git_merge", "abort_remote_git_merge", { folder });
  return invoke<void>(cmd, args);
}
