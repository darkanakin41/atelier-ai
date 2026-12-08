import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { normalizeProfiles, type MachineProfile } from "@/lib/machineProfiles";
import { normalizeConnectors, type ConnectorDefinition } from "@/lib/connectors";
import type { AutoUpdaterOwners } from "@/lib/profileDrift";
import { omitKey } from "@/lib/omitKey";

const store = new LazyStore("machine-profiles.json");

type State = {
  profiles: MachineProfile[];
  // hostKey ("local" or an SSH alias) → profile id. One profile per machine.
  assignments: Record<string, string>;
  // hostKey → who turned Claude Code's auto-updater off in each account.
  autoUpdater: Record<string, AutoUpdaterOwners>;
  // The connector catalog profiles pick from, keyed by name. Secret values
  // are not here: they live in the OS keychain.
  connectors: ConnectorDefinition[];
  load: () => Promise<void>;
  createProfile: (name: string) => Promise<MachineProfile>;
  saveProfile: (profile: MachineProfile) => Promise<void>;
  deleteProfile: (id: string) => Promise<void>;
  assign: (hostKey: string, profileId: string | null) => Promise<void>;
  setAutoUpdaterOwner: (hostKey: string, configDir: string, owner: "atelier" | "user" | null) => Promise<void>;
  saveConnector: (connector: ConnectorDefinition) => Promise<void>;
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
  // Saves run one at a time: each builds on the catalog the previous one
  // left, so two saves in flight don't overwrite each other.
  let connectorSaves: Promise<void> = Promise.resolve();
  const persistConnector = async (connector: ConnectorDefinition) => {
    const current = get().connectors;
    const connectors = current.some((c) => c.name === connector.name)
      ? current.map((c) => (c.name === connector.name ? connector : c))
      : [...current, connector];
    // Persisted first: a catalog in memory that failed to save would make
    // the retry of a new connector clash with its own name.
    await setPersisted(store, "connectors", connectors);
    set({ connectors });
  };

  return {
    profiles: [],
    assignments: {},
    autoUpdater: {},
    connectors: [],

    load: async () => {
      const [profiles, assignments, autoUpdater, connectors] = await Promise.all([
        getPersisted<unknown>(store, "profiles", []),
        getPersisted<Record<string, string>>(store, "assignments", {}),
        getPersisted<Record<string, AutoUpdaterOwners>>(store, "autoUpdater", {}),
        getPersisted<unknown>(store, "connectors", []),
      ]);
      set({ profiles: normalizeProfiles(profiles), assignments, autoUpdater, connectors: normalizeConnectors(connectors) });
    },

    createProfile: async (name) => {
      const profile: MachineProfile = { id: crypto.randomUUID(), name, description: "", agents: [], connectors: [] };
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

    saveConnector: (connector) => {
      const save = connectorSaves.then(() => persistConnector(connector));
      connectorSaves = save.catch(() => {});
      return save;
    },
  };
});

export function useAssignedProfile(hostKey: string): MachineProfile | undefined {
  return useMachineProfiles((s) => s.profiles.find((p) => p.id === s.assignments[hostKey]));
}
