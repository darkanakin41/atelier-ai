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

export function readGitDiff(folder: string, scope: DiffScope = "all"): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_git_diff", { folder, scope });
}

export function readRemoteGitDiff(host: string, folder: string, scope: DiffScope = "all"): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_remote_git_diff", { host, folder, scope });
}
