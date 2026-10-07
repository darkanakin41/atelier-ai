import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { removeAndPersist } from "@/lib/removeAndPersist";
import type { SshHost } from "@/lib/agents";

export type RegisteredSshHost = SshHost;

const KEY = "hosts";
const store = new LazyStore("ssh-hosts.json");

type State = {
  hosts: RegisteredSshHost[];
  load: () => Promise<void>;
  addHost: (host: RegisteredSshHost) => Promise<void>;
  updateHost: (alias: string, patch: Partial<RegisteredSshHost>) => Promise<void>;
  removeHost: (alias: string) => Promise<void>;
  importHosts: (hosts: RegisteredSshHost[]) => Promise<void>;
};

export const useSshHosts = create<State>((set, get) => ({
  hosts: [],

  load: async () => {
    const saved = await getPersisted<RegisteredSshHost[]>(store, KEY, []);
    set({ hosts: saved });
  },

  addHost: async (host) => {
    const next = [...get().hosts, host];
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },

  updateHost: async (alias, patch) => {
    const next = get().hosts.map((h) => (h.alias === alias ? { ...h, ...patch } : h));
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },

  removeHost: async (alias) => {
    const prev = get().hosts;
    const removed = prev.find((h) => h.alias === alias);
    const next = prev.filter((h) => h.alias !== alias);
    await removeAndPersist(store, KEY, removed, next, () => get().hosts, (hosts) => set({ hosts }));
  },

  importHosts: async (hosts) => {
    const existing = new Set(get().hosts.map((h) => h.alias));
    const toAdd = hosts
      .filter((h) => !existing.has(h.alias))
      .map((h): RegisteredSshHost => ({ ...h, source: "ssh-config" }));
    if (toAdd.length === 0) return;
    const next = [...get().hosts, ...toAdd];
    set({ hosts: next });
    await setPersisted(store, KEY, next);
  },
}));
