import { create } from "zustand";

export type RecentFile = { name: string; path: string };

const MAX_PER_WORKSPACE = 8;

type State = {
  files: Record<string, RecentFile[]>;
  add: (workspaceId: string, file: RecentFile) => void;
};

export const useRecentFiles = create<State>((set, get) => ({
  files: {},
  add: (workspaceId, file) => {
    const current = get().files[workspaceId] ?? [];
    const deduped = current.filter((f) => f.path !== file.path);
    set({
      files: {
        ...get().files,
        [workspaceId]: [file, ...deduped].slice(0, MAX_PER_WORKSPACE),
      },
    });
  },
}));
