import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { normalizeProfiles, type MachineProfile } from "@/lib/machineProfiles";
import type { AutoUpdaterOwners } from "@/lib/profileDrift";
import { omitKey } from "@/lib/omitKey";

const store = new LazyStore("machine-profiles.json");

type State = {
  profiles: MachineProfile[];
  // hostKey ("local" or an SSH alias) → profile id. One profile per machine.
  assignments: Record<string, string>;
  // hostKey → who turned Claude Code's auto-updater off in each account.
  autoUpdater: Record<string, AutoUpdaterOwners>;
  load: () => Promise<void>;
  createProfile: (name: string) => Promise<MachineProfile>;
  saveProfile: (profile: MachineProfile) => Promise<void>;
  deleteProfile: (id: string) => Promise<void>;
  assign: (hostKey: string, profileId: string | null) => Promise<void>;
  setAutoUpdaterOwner: (hostKey: string, configDir: string, owner: "atelier" | "user" | null) => Promise<void>;
};

export const useMachineProfiles = create<State>((set, get) => {
  const saveProfiles = async (profiles: MachineProfile[]) => {
    set({ profiles });
    await setPersisted(store, "profiles", profiles);
  };
  const saveAssignments = async (assignments: Record<string, string>) => {
    set({ assignments });
    await setPersisted(store, "assignments", assignments);
  };

  return {
    profiles: [],
    assignments: {},
    autoUpdater: {},

    load: async () => {
      const [profiles, assignments, autoUpdater] = await Promise.all([
        getPersisted<unknown>(store, "profiles", []),
        getPersisted<Record<string, string>>(store, "assignments", {}),
        getPersisted<Record<string, AutoUpdaterOwners>>(store, "autoUpdater", {}),
      ]);
      set({ profiles: normalizeProfiles(profiles), assignments, autoUpdater });
    },

    createProfile: async (name) => {
      const profile: MachineProfile = { id: crypto.randomUUID(), name, description: "", agents: [] };
      await saveProfiles([...get().profiles, profile]);
      return profile;
    },

    saveProfile: async (profile) => {
      await saveProfiles(get().profiles.map((p) => (p.id === profile.id ? profile : p)));
    },

    deleteProfile: async (id) => {
      await saveProfiles(get().profiles.filter((p) => p.id !== id));
      const assignments = Object.fromEntries(Object.entries(get().assignments).filter(([, profileId]) => profileId !== id));
      await saveAssignments(assignments);
    },

    assign: async (hostKey, profileId) => {
      const current = get().assignments;
      await saveAssignments(profileId ? { ...current, [hostKey]: profileId } : omitKey(current, hostKey));
    },

    setAutoUpdaterOwner: async (hostKey, configDir, owner) => {
      const current = get().autoUpdater;
      const owners = current[hostKey] ?? {};
      const autoUpdater = {
        ...current,
        [hostKey]: owner ? { ...owners, [configDir]: owner } : omitKey(owners, configDir),
      };
      set({ autoUpdater });
      await setPersisted(store, "autoUpdater", autoUpdater);
    },
  };
});

export function useAssignedProfile(hostKey: string): MachineProfile | undefined {
  return useMachineProfiles((s) => s.profiles.find((p) => p.id === s.assignments[hostKey]));
}
