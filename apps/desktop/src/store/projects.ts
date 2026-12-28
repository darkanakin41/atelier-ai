import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { removeAndPersist } from "@/lib/removeAndPersist";
import { addAndPersist } from "@/lib/addAndPersist";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import type { ProjectCheck } from "@/lib/projectCheck";

export type Project = {
  id: string;
  name: string;
  // undefined = local machine; else an SSH host alias (same convention as
  // Workspace.remoteHost).
  host?: string;
  // Curated folder paths on `host` — the only folders offerable when
  // creating a workspace inside this project.
  folders: string[];
  defaultAgentId: AgentId;
  // Inherited by every workspace in this project — see
  // lib/resolveInheritedConfig.ts. A workspace's own env/launchDefaults
  // override these per key/field; they are resolved at launch time, never
  // copied onto the workspace.
  env?: Record<string, string>;
  launchDefaults?: LaunchOptions;
  // Off until the user sets a command.
  check?: ProjectCheck;
  createdAt: number;
};

const KEY = "projects";
const store = new LazyStore("projects.json");

type State = {
  projects: Project[];
  loaded: boolean;
  load: () => Promise<void>;
  create: (input: { name: string; host?: string; folders?: string[]; defaultAgentId: AgentId }) => Promise<string>;
  rename: (id: string, name: string) => Promise<void>;
  update: (
    id: string,
    patch: Partial<Pick<Project, "host" | "defaultAgentId" | "env" | "launchDefaults" | "check">>,
  ) => Promise<void>;
  addFolder: (id: string, folder: string) => Promise<void>;
  removeFolder: (id: string, folder: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
};

export const useProjects = create<State>((set, get) => ({
  projects: [],
  loaded: false,

  load: async () => {
    const projects = await getPersisted<Project[]>(store, KEY, []);
    set({ projects, loaded: true });
  },

  create: async ({ name, host, folders, defaultAgentId }) => {
    const id = crypto.randomUUID();
    const project: Project = {
      id,
      name: name.trim(),
      host,
      folders: folders ?? [],
      defaultAgentId,
      createdAt: Date.now(),
    };
    await addAndPersist(store, KEY, project, () => get().projects, (projects) => set({ projects }));
    return id;
  },

  rename: async (id, name) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = get().projects.map((p) => (p.id === id ? { ...p, name: trimmed } : p));
    set({ projects: next });
    await setPersisted(store, KEY, next);
  },

  update: async (id, patch) => {
    const next = get().projects.map((p) => (p.id === id ? { ...p, ...patch } : p));
    set({ projects: next });
    await setPersisted(store, KEY, next);
  },

  addFolder: async (id, folder) => {
    const next = get().projects.map((p) =>
      p.id === id && !p.folders.includes(folder) ? { ...p, folders: [...p.folders, folder] } : p,
    );
    set({ projects: next });
    await setPersisted(store, KEY, next);
  },

  removeFolder: async (id, folder) => {
    const next = get().projects.map((p) =>
      p.id === id ? { ...p, folders: p.folders.filter((f) => f !== folder) } : p,
    );
    set({ projects: next });
    await setPersisted(store, KEY, next);
  },

  remove: async (id) => {
    const prev = get().projects;
    const removed = prev.find((p) => p.id === id);
    const next = prev.filter((p) => p.id !== id);
    await removeAndPersist(store, KEY, removed, next, () => get().projects, (projects) => set({ projects }));
  },
}));
