import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export function fetchWorkspaceFiles(folder: string, remoteHost?: string): Promise<string[]> {
  const [cmd, args] = localOrRemote(remoteHost, "list_workspace_files", "list_remote_workspace_files", { folder });
  return invoke<string[]>(cmd, args);
}
