import { invoke } from "@tauri-apps/api/core";
import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";

export type GitBranch = { name: string; isRemote: boolean; isCurrent: boolean };

export function listGitBranches(folder: string, remoteHost?: string): Promise<GitBranch[]> {
  const [cmd, args] = localOrRemote(remoteHost, "list_git_branches", "list_remote_git_branches", { folder });
  return invokeList<GitBranch>(cmd, args);
}

export function checkoutGitBranch(folder: string, branch: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "checkout_git_branch", "checkout_remote_git_branch", {
    folder,
    branch,
  });
  return invoke<void>(cmd, args);
}
