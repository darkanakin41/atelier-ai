import { create } from "zustand";
import { computeDiffStat, type FileDiff } from "@/lib/gitDiff";

export type WorkspaceGitFile = { path: string; status: string; added: number; removed: number };
export type WorkspaceGitSummary = { files: number; added: number; removed: number; entries: WorkspaceGitFile[] };

export function summarizeFileDiff(files: Pick<FileDiff, "path" | "status" | "hunks">[]): WorkspaceGitSummary {
  let added = 0;
  let removed = 0;
  const entries = files.map((file) => {
    const stat = computeDiffStat(file as FileDiff);
    added += stat.added;
    removed += stat.removed;
    return { path: file.path, status: file.status, added: stat.added, removed: stat.removed };
  });
  return { files: files.length, added, removed, entries };
}

type State = {
  byWorkspace: Record<string, WorkspaceGitSummary>;
  setSummary: (workspaceId: string, files: Pick<FileDiff, "path" | "status" | "hunks">[]) => void;
  clear: (workspaceId: string) => void;
};

// The WorkspacePanel owns the diff fetch; this store lets the shell surface
// the changed-file count without a second git read.
export const useWorkspaceGitSummary = create<State>((set) => ({
  byWorkspace: {},

  setSummary: (workspaceId, files) => {
    const summary = summarizeFileDiff(files);
    set((s) => {
      const prev = s.byWorkspace[workspaceId];
      if (
        prev &&
        prev.files === summary.files &&
        prev.added === summary.added &&
        prev.removed === summary.removed &&
        prev.entries.length === summary.entries.length &&
        prev.entries.every((entry, i) => entry.path === summary.entries[i].path && entry.status === summary.entries[i].status && entry.added === summary.entries[i].added && entry.removed === summary.entries[i].removed)
      ) {
        return s;
      }
      return { byWorkspace: { ...s.byWorkspace, [workspaceId]: summary } };
    });
  },

  clear: (workspaceId) => {
    set((s) => {
      if (!(workspaceId in s.byWorkspace)) return s;
      const { [workspaceId]: _removed, ...byWorkspace } = s.byWorkspace;
      return { byWorkspace };
    });
  },
}));
