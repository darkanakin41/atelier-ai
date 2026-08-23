import { invoke } from "@tauri-apps/api/core";

export type DiffLine = {
  origin: "+" | "-" | " ";
  content: string;
  oldLineno: number | null;
  newLineno: number | null;
};

export type DiffHunk = { header: string; lines: DiffLine[] };

export type FileDiff = { path: string; status: string; hunks: DiffHunk[] };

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
  return invoke<FileDiff[]>("read_git_diff", { folder, scope });
}

export function readRemoteGitDiff(host: string, folder: string, scope: DiffScope = "all"): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_remote_git_diff", { host, folder, scope });
}
