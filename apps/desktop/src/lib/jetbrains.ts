import { invoke } from "@tauri-apps/api/core";

export function openInJetBrains(target: string, remoteHost: string | null): Promise<void> {
  return invoke("open_in_jetbrains", { target, remoteHost });
}
