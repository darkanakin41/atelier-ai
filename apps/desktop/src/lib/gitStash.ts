import { invoke } from "@tauri-apps/api/core";
import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GitStashInfo = { index: number; message: string };

export function listGitStashes(folder: string, remoteHost?: string): Promise<GitStashInfo[]> {
  const [cmd, args] = localOrRemote(remoteHost, "list_git_stashes", "list_remote_git_stashes", { folder });
  return invokeList<GitStashInfo>(cmd, args);
}

export function createGitStash(folder: string, message: string | undefined, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "create_git_stash", "create_remote_git_stash", {
    folder,
    message,
  });
  return invoke<void>(cmd, args);
}

export function applyGitStash(folder: string, index: number, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "apply_git_stash", "apply_remote_git_stash", { folder, index });
  return invoke<void>(cmd, args);
}

export function dropGitStash(folder: string, index: number, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "drop_git_stash", "drop_remote_git_stash", { folder, index });
  return invoke<void>(cmd, args);
}
