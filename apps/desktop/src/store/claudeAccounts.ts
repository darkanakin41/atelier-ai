import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";

// hostKey is "local" or an SSH host alias. This mapping is advisory only —
// it goes stale the moment a user runs `claude login`/`logout` outside
// Atelier, or another process swaps the same host's credential files. It
// exists solely to power the pre-launch same-host-different-account warning,
// not as a source of truth for which identity is actually live on a host.
export type HostActiveAccount = Record<string, string>;

const KEY = "hostActiveAccount";
const store = new LazyStore("claude-accounts.json");

type State = {
  hostActiveAccount: HostActiveAccount;
  load: () => Promise<void>;
  setHostActiveAccount: (hostKey: string, accountId: string) => Promise<void>;
};

export const useClaudeAccounts = create<State>((set, get) => ({
  hostActiveAccount: {},

  load: async () => {
    const saved = await getPersisted<HostActiveAccount>(store, KEY, {});
    set({ hostActiveAccount: saved });
  },

  setHostActiveAccount: async (hostKey, accountId) => {
    const next = { ...get().hostActiveAccount, [hostKey]: accountId };
    set({ hostActiveAccount: next });
    await setPersisted(store, KEY, next);
  },
}));
