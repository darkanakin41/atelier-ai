import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export function createGitWorktree(
  folder: string,
  path: string,
  branch: string,
  remoteHost?: string,
): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "create_git_worktree", "create_remote_git_worktree", {
    folder,
    path,
    branch,
  });
  return invoke<void>(cmd, args);
}

export function removeGitWorktree(folder: string, worktreePath: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "remove_git_worktree", "remove_remote_git_worktree", {
    folder,
    worktreePath,
  });
  return invoke<void>(cmd, args);
}
