import { invoke } from "@tauri-apps/api/core";
import { localOrRemote } from "@/lib/workspaceIpc";

export type BlameLine = { line: number; commitHash: string; author: string; date: string };

export function readGitBlame(folder: string, path: string, remoteHost?: string): Promise<BlameLine[]> {
  const [cmd, args] = localOrRemote(remoteHost, "read_git_blame", "read_remote_git_blame", { folder, path });
  return invoke<BlameLine[]>(cmd, args);
}

// `path` on a CodeViewer pane is absolute (see FileExplorer's absolutePath),
// but the blame commands (like every other git command in this codebase)
// expect a path relative to the repo's working directory.
export function relativeBlamePath(folder: string, absolutePath: string): string {
  const normalizedFolder = folder.replace(/\/+$/, "");
  const prefix = `${normalizedFolder}/`;
  return absolutePath.startsWith(prefix) ? absolutePath.slice(prefix.length) : absolutePath;
}
