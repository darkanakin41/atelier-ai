import { invoke } from "@tauri-apps/api/core";

export type DiffLine = {
  origin: "+" | "-" | " ";
  content: string;
  oldLineno: number | null;
  newLineno: number | null;
};

export type DiffHunk = { header: string; lines: DiffLine[] };

export type FileDiff = { path: string; status: string; hunks: DiffHunk[] };

export function readGitDiff(folder: string): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_git_diff", { folder });
}

export function readRemoteGitDiff(host: string, folder: string): Promise<FileDiff[]> {
  return invoke<FileDiff[]>("read_remote_git_diff", { host, folder });
}
