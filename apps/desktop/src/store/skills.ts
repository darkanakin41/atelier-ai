import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { mergeSkills, type MergedSkill, type LocalSkill } from "@/lib/mergeSkills";
import { bumpRecency, evictBeyondCap } from "@/lib/lruOrder";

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

// Local enumeration targets the workspace's own machine (remote host over
// SSH when remoteHost is set, otherwise this machine). There is no skill
// server — serverAvailable is always false, which hides the server-only
// affordances (install/upload) in the UI.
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
  const serverAvailable = false;
  return readLocal(folder, remoteHost)
    .then((local) => {
      const rows = mergeSkills([], local);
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

  // No skill server exists — these are unreachable from the UI (gated behind
  // serverAvailable, which is always false) but kept for the store's shape.
  install: async () => {
    throw new Error("No skill server configured");
  },

  update: async (name, scope, folder, remoteHost) => {
    await get().install(name, scope, folder, remoteHost);
  },

  upload: async () => {
    throw new Error("No skill server configured");
  },
}));
