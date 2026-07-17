import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { useBackend } from "@/store/backend";
import { mergeSkills, type MergedSkill, type LocalSkill } from "@/lib/mergeSkills";
import { bumpRecency, evictBeyondCap } from "@/lib/lruOrder";
import type { SkillFile } from "@atelier/shared";

type Scope = "user" | "project";

const SKILLS_TTL = 5 * 60 * 1000;

// Bounds the number of distinct folder|host workspaces cached (LRU cap-and-evict
// via lib/lruOrder, shared with the WebGL renderer pool) so a user who visits
// many workspaces over a session doesn't grow this forever.
const CACHE_CAP = 16;

type CacheEntry = { rows: MergedSkill[]; serverAvailable: boolean; fetchedAt: number };

type State = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  error: string | null;
  currentKey: string | null;
  serverAvailable: boolean;
  cache: Record<string, CacheEntry>;
  // Recency order, most-recently-used first; parallel to `cache`'s keys.
  cacheOrder: string[];
  view: (workspaceId: string, folder: string, remoteHost: string | null) => Promise<void>;
  refresh: (workspaceId: string, folder: string, remoteHost: string | null) => Promise<void>;
  install: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
  update: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
  upload: (name: string, scope: Scope, folder: string, description: string, remoteHost: string | null) => Promise<void>;
};

function readLocal(folder: string, remoteHost: string | null): Promise<LocalSkill[]> {
  return remoteHost
    ? invoke<LocalSkill[]>("read_remote_skills", { host: remoteHost, folder })
    : invoke<LocalSkill[]>("read_local_skills", { folder });
}

function writeTree(name: string, scope: Scope, folder: string, files: SkillFile[], remoteHost: string | null): Promise<void> {
  return remoteHost
    ? invoke("write_remote_skill_tree", { host: remoteHost, folder, scope, name, files })
    : invoke("write_local_skill_tree", { folder, scope, name, files });
}

function readTree(name: string, scope: Scope, folder: string, remoteHost: string | null): Promise<SkillFile[]> {
  return remoteHost
    ? invoke<SkillFile[]>("read_remote_skill_tree", { host: remoteHost, folder, scope, name })
    : invoke<SkillFile[]>("read_local_skill_tree", { folder, scope, name });
}

// Shared fetch: local enumeration targets the workspace's own machine (remote
// host over SSH when remoteHost is set, otherwise this machine) and is the
// essential source — a failure here is a real error. The backend store is
// optional: when it isn't reachable (e.g. not deployed) we still show local
// skills, and serverAvailable=false hides the server-only affordances.
// The `currentKey` guard prevents a slow background fetch for one workspace
// from clobbering the view after the user has switched to another.
function fetchInto(
  set: (partial: Partial<State> | ((s: State) => Partial<State>)) => void,
  get: () => State,
  key: string,
  folder: string,
  remoteHost: string | null,
  background: boolean,
): Promise<void> {
  if (!background && get().currentKey === key) set({ status: "loading", error: null });
  let serverAvailable = true;
  const serverP = useBackend
    .getState()
    .client.getSkills()
    .catch(() => {
      serverAvailable = false;
      return [];
    });
  return Promise.all([readLocal(folder, remoteHost), serverP])
    .then(([local, server]) => {
      const rows = mergeSkills(server, local);
      const entry: CacheEntry = { rows, serverAvailable, fetchedAt: Date.now() };
      set((s) => {
        const cache = { ...s.cache, [key]: entry };
        const { kept, evicted } = evictBeyondCap(bumpRecency(s.cacheOrder, key), CACHE_CAP);
        for (const k of evicted) delete cache[k];
        return {
          cache,
          cacheOrder: kept,
          ...(s.currentKey === key ? { rows, serverAvailable, status: "done", error: null } : {}),
        };
      });
    })
    .catch((e) => {
      if (get().currentKey === key) set({ status: "error", error: e instanceof Error ? e.message : String(e) });
    });
}

export const useSkills = create<State>((set, get) => ({
  rows: [],
  status: "idle",
  error: null,
  currentKey: null,
  serverAvailable: true,
  cache: {},
  cacheOrder: [],

  view: async (_workspaceId, folder, remoteHost) => {
    const key = `${folder}|${remoteHost ?? ""}`;
    const entry = get().cache[key];
    if (entry) {
      set((s) => ({
        currentKey: key,
        rows: entry.rows,
        serverAvailable: entry.serverAvailable,
        status: "done",
        error: null,
        cacheOrder: bumpRecency(s.cacheOrder, key),
      }));
      if (Date.now() - entry.fetchedAt > SKILLS_TTL) await fetchInto(set, get, key, folder, remoteHost, true);
      return;
    }
    set({ currentKey: key });
    await fetchInto(set, get, key, folder, remoteHost, false);
  },

  refresh: async (_workspaceId, folder, remoteHost) => {
    const key = `${folder}|${remoteHost ?? ""}`;
    set({ currentKey: key });
    await fetchInto(set, get, key, folder, remoteHost, false);
  },

  install: async (name, scope, folder, remoteHost) => {
    const client = useBackend.getState().client;
    const tree = await client.getSkill(name);
    await writeTree(name, scope, folder, tree.files, remoteHost);
    await get().refresh("", folder, remoteHost);
  },

  update: async (name, scope, folder, remoteHost) => {
    await get().install(name, scope, folder, remoteHost);
  },

  upload: async (name, scope, folder, description, remoteHost) => {
    const client = useBackend.getState().client;
    const files = await readTree(name, scope, folder, remoteHost);
    await client.createSkill({ name, description, files });
    await get().refresh("", folder, remoteHost);
  },
}));
