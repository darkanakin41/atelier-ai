import { invoke } from "@tauri-apps/api/core";
import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";
import type { GitCommit } from "@/lib/gitCommits";

export type RebaseAction = "pick" | "squash" | "fixup" | "drop";

export type RebasePlanStep = { hash: string; action: RebaseAction };

export type RebaseState = { inProgress: boolean; conflicted: boolean };

export function listGitRebaseCommits(folder: string, base: string, remoteHost?: string): Promise<GitCommit[]> {
  const [cmd, args] = localOrRemote(remoteHost, "list_git_rebase_commits", "list_remote_git_rebase_commits", {
    folder,
    base,
  });
  return invokeList<GitCommit>(cmd, args);
}

export function readGitRebaseState(folder: string, remoteHost?: string): Promise<RebaseState> {
  const [cmd, args] = localOrRemote(remoteHost, "git_rebase_state", "remote_git_rebase_state", { folder });
  return invoke<RebaseState>(cmd, args);
}

export function applyGitRebase(
  folder: string,
  base: string,
  plan: RebasePlanStep[],
  remoteHost?: string,
): Promise<RebaseState> {
  const [cmd, args] = localOrRemote(remoteHost, "apply_git_rebase", "apply_remote_git_rebase", { folder, base, plan });
  return invoke<RebaseState>(cmd, args);
}

export function continueGitRebase(folder: string, remoteHost?: string): Promise<RebaseState> {
  const [cmd, args] = localOrRemote(remoteHost, "continue_git_rebase", "continue_remote_git_rebase", { folder });
  return invoke<RebaseState>(cmd, args);
}

export function abortGitRebase(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "abort_git_rebase", "abort_remote_git_rebase", { folder });
  return invoke<void>(cmd, args);
}
