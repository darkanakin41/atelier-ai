import { useMemo } from "react";
import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { hostKeyFor, NO_PROFILES, type ClaudeProfile } from "@/lib/claudeProfiles";

// hostKey ("local" or an SSH host alias) → that machine's Claude accounts.
export type ProfilesByHost = Record<string, ClaudeProfile[]>;

const KEY = "profiles";
const store = new LazyStore("claude-accounts.json");

type State = {
  profiles: ProfilesByHost;
  load: () => Promise<void>;
  addProfile: (hostKey: string, label: string, configDir: string) => Promise<void>;
  removeProfile: (hostKey: string, id: string) => Promise<void>;
};

export const useClaudeAccounts = create<State>((set, get) => {
  const save = async (profiles: ProfilesByHost) => {
    set({ profiles });
    await setPersisted(store, KEY, profiles);
  };

  return {
    profiles: {},

    load: async () => {
      set({ profiles: await getPersisted<ProfilesByHost>(store, KEY, {}) });
    },

    addProfile: async (hostKey, label, configDir) => {
      const current = get().profiles;
      const profile: ClaudeProfile = { id: crypto.randomUUID(), label, configDir };
      await save({ ...current, [hostKey]: [...(current[hostKey] ?? []), profile] });
    },

    removeProfile: async (hostKey, id) => {
      const current = get().profiles;
      await save({ ...current, [hostKey]: (current[hostKey] ?? []).filter((p) => p.id !== id) });
    },
  };
});

export function useHostProfiles(remoteHost?: string): ClaudeProfile[] {
  return useClaudeAccounts((s) => s.profiles[hostKeyFor(remoteHost)]) ?? NO_PROFILES;
}

// Every Claude account folder of a machine; "" is the default ~/.claude.
export function useAccountDirs(remoteHost?: string): string[] {
  const accounts = useHostProfiles(remoteHost);
  return useMemo(() => ["", ...accounts.map((a) => a.configDir)], [accounts]);
}
