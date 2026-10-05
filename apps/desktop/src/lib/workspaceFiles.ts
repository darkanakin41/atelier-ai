import { invokeList } from "@/lib/invokeList";
import { localOrRemote } from "@/lib/workspaceIpc";

export function fetchWorkspaceFiles(folder: string, remoteHost?: string): Promise<string[]> {
  const [cmd, args] = localOrRemote(remoteHost, "list_workspace_files", "list_remote_workspace_files", { folder });
  return invokeList<string>(cmd, args);
}

export type FsEntry = { name: string; is_dir: boolean };

export function fetchDirEntries(folder: string, showIgnored: boolean, remoteHost?: string): Promise<FsEntry[]> {
  const [cmd, args] = localOrRemote(remoteHost, "local_read_dir", "remote_read_dir", { folder, showIgnored });
  return invokeList<FsEntry>(cmd, args);
}
