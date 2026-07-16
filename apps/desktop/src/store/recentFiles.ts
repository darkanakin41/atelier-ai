import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";

export type RecentFile = { name: string; path: string };

const MAX_PER_WORKSPACE = 8;

const KEY = "files";
const store = new LazyStore("recent-files.json");

type State = {
  files: Record<string, RecentFile[]>;
  loaded: boolean;
  load: () => Promise<void>;
  add: (workspaceId: string, file: RecentFile) => void;
};

export const useRecentFiles = create<State>((set, get) => ({
  files: {},
  loaded: false,

  load: async () => {
    const saved = await getPersisted<Record<string, RecentFile[]>>(store, KEY, {});
    set({ files: saved, loaded: true });
  },

  add: (workspaceId, file) => {
    const current = get().files[workspaceId] ?? [];
    const deduped = current.filter((f) => f.path !== file.path);
    const files = {
      ...get().files,
      [workspaceId]: [file, ...deduped].slice(0, MAX_PER_WORKSPACE),
    };
    set({ files });
    void setPersisted(store, KEY, files);
  },
}));
