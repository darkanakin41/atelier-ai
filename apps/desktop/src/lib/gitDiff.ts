import { invoke } from "@tauri-apps/api/core";
import { invokeList } from "@/lib/invokeList";

export type DiffLine = {
  origin: "+" | "-" | " ";
  content: string;
  oldLineno: number | null;
  newLineno: number | null;
};

export type DiffHunk = { header: string; lines: DiffLine[] };

export type FileDiff = { path: string; status: string; hunks: DiffHunk[]; staged: boolean };

export type DiffScope = "staged" | "unstaged" | "all";

export type DiffStat = { added: number; removed: number };

export function computeDiffStat(file: FileDiff): DiffStat {
  let added = 0;
  let removed = 0;
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.origin === "+") added += 1;
      else if (line.origin === "-") removed += 1;
    }
  }
  return { added, removed };
}

export function readGitDiff(folder: string, scope: DiffScope = "all"): Promise<FileDiff[]> {
  return invokeList<FileDiff>("read_git_diff", { folder, scope });
}

export function readRemoteGitDiff(host: string, folder: string, scope: DiffScope = "all"): Promise<FileDiff[]> {
  return invokeList<FileDiff>("read_remote_git_diff", { host, folder, scope });
}

export function stageGitFile(folder: string, path: string): Promise<void> {
  return invoke<void>("stage_git_file", { folder, path });
}

export function unstageGitFile(folder: string, path: string): Promise<void> {
  return invoke<void>("unstage_git_file", { folder, path });
}

export function stageRemoteGitFile(host: string, folder: string, path: string): Promise<void> {
  return invoke<void>("stage_remote_git_file", { host, folder, path });
}

export function unstageRemoteGitFile(host: string, folder: string, path: string): Promise<void> {
  return invoke<void>("unstage_remote_git_file", { host, folder, path });
}

export function commitGitChanges(folder: string, summary: string, body?: string): Promise<void> {
  return invoke<void>("commit_git_changes", { folder, summary, body: body ?? null });
}

export function commitRemoteGitChanges(host: string, folder: string, summary: string, body?: string): Promise<void> {
  return invoke<void>("commit_remote_git_changes", { host, folder, summary, body: body ?? null });
}
