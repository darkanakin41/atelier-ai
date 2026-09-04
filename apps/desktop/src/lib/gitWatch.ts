import { invoke } from "@tauri-apps/api/core";

export function startGitWatch(folder: string): Promise<void> {
  return invoke("start_git_watch", { folder });
}

export function stopGitWatch(folder: string): Promise<void> {
  return invoke("stop_git_watch", { folder });
}
