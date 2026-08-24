import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";

const MAX_PER_HOST = 5;

const KEY = "paths";
const store = new LazyStore("remote-browse-paths.json");

type State = {
  paths: Record<string, string[]>;
  loaded: boolean;
  load: () => Promise<void>;
  record: (host: string, path: string) => void;
};

export const useRemoteBrowsePaths = create<State>((set, get) => ({
  paths: {},
  loaded: false,

  load: async () => {
    const saved = await getPersisted<Record<string, string[]>>(store, KEY, {});
    set({ paths: saved, loaded: true });
  },

  record: (host, path) => {
    const current = get().paths[host] ?? [];
    const deduped = current.filter((p) => p !== path);
    const paths = {
      ...get().paths,
      [host]: [path, ...deduped].slice(0, MAX_PER_HOST),
    };
    set({ paths });
    void setPersisted(store, KEY, paths);
  },
}));
