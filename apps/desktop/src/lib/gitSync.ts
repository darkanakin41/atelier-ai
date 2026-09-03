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
