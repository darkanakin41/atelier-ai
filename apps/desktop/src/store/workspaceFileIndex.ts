import { create } from "zustand";
import { fetchWorkspaceFiles } from "@/lib/workspaceFiles";

type Entry = { status: "loading" | "done" | "error"; files: string[] };

type State = {
  entries: Record<string, Entry>;
  // Bumped by invalidate() so a fetch started before it can tell it's been
  // superseded and drop its result instead of resurrecting a stale list.
  generations: Record<string, number>;
  // Lazily fetches the workspace's full file list (git-tracked + untracked,
  // excluding ignored) and caches it by workspace id. A no-op while already
  // loading or loaded — callers that want fresh data go through invalidate()
  // first (e.g. on a "git-changed" filesystem event). Retries on a previous
  // "error" entry rather than caching the failure forever.
  load: (workspaceId: string, folder: string, remoteHost?: string) => void;
  invalidate: (workspaceId: string) => void;
};

export const useWorkspaceFileIndex = create<State>((set, get) => ({
  entries: {},
  generations: {},

  load: (workspaceId, folder, remoteHost) => {
    const existing = get().entries[workspaceId];
    if (existing && existing.status !== "error") return;
    const generation = get().generations[workspaceId] ?? 0;
    set((s) => ({ entries: { ...s.entries, [workspaceId]: { status: "loading", files: [] } } }));
    fetchWorkspaceFiles(folder, remoteHost)
      .then((files) => {
        if ((get().generations[workspaceId] ?? 0) !== generation) return;
        set((s) => ({ entries: { ...s.entries, [workspaceId]: { status: "done", files } } }));
      })
      .catch(() => {
        if ((get().generations[workspaceId] ?? 0) !== generation) return;
        set((s) => ({ entries: { ...s.entries, [workspaceId]: { status: "error", files: [] } } }));
      });
  },

  invalidate: (workspaceId) => {
    set((s) => {
      const generations = { ...s.generations, [workspaceId]: (s.generations[workspaceId] ?? 0) + 1 };
      if (!(workspaceId in s.entries)) return { generations };
      const { [workspaceId]: _removed, ...entries } = s.entries;
      return { entries, generations };
    });
  },
}));
