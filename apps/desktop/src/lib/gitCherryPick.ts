import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type CherryPickState = { inProgress: boolean; conflicted: boolean };

export function readGitCherryPickState(folder: string, remoteHost?: string): Promise<CherryPickState> {
  const [cmd, args] = localOrRemote(remoteHost, "git_cherry_pick_state", "remote_git_cherry_pick_state", { folder });
  return invoke<CherryPickState>(cmd, args);
}

export function cherryPickGitCommit(folder: string, commitId: string, remoteHost?: string): Promise<CherryPickState> {
  const [cmd, args] = localOrRemote(remoteHost, "cherry_pick_git_commit", "cherry_pick_remote_git_commit", {
    folder,
    commitId,
  });
  return invoke<CherryPickState>(cmd, args);
}

export function continueGitCherryPick(folder: string, remoteHost?: string): Promise<CherryPickState> {
  const [cmd, args] = localOrRemote(remoteHost, "continue_git_cherry_pick", "continue_remote_git_cherry_pick", { folder });
  return invoke<CherryPickState>(cmd, args);
}

export function abortGitCherryPick(folder: string, remoteHost?: string): Promise<void> {
  const [cmd, args] = localOrRemote(remoteHost, "abort_git_cherry_pick", "abort_remote_git_cherry_pick", { folder });
  return invoke<void>(cmd, args);
}
