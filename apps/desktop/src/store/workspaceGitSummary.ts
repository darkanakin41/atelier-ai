import { create } from "zustand";
import { computeDiffStat, type FileDiff } from "@/lib/gitDiff";

export type WorkspaceGitSummary = { files: number; added: number; removed: number };

export function summarizeFileDiff(files: Pick<FileDiff, "hunks">[]): WorkspaceGitSummary {
  let added = 0;
  let removed = 0;
  for (const file of files) {
    const stat = computeDiffStat(file as FileDiff);
    added += stat.added;
    removed += stat.removed;
  }
  return { files: files.length, added, removed };
}

type State = {
  byWorkspace: Record<string, WorkspaceGitSummary>;
  setSummary: (workspaceId: string, files: Pick<FileDiff, "hunks">[]) => void;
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
        prev.removed === summary.removed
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
