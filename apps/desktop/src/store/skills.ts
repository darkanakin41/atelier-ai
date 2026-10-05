import { create } from "zustand";
import { invokeList } from "@/lib/invokeList";
import { mergeSkills, type MergedSkill, type LocalSkill } from "@/lib/mergeSkills";
import { bumpRecency, evictBeyondCap } from "@/lib/lruOrder";
import { stripFrontmatter } from "@/lib/skillMarkdown";

type Scope = "user" | "project" | "plugin";

const SKILLS_TTL = 5 * 60 * 1000;

// Bounds the number of distinct folder|host workspaces cached (LRU cap-and-evict
// via lib/lruOrder, shared with the WebGL renderer pool) so a user who visits
// many workspaces over a session doesn't grow this forever.
const CACHE_CAP = 16;

type CacheEntry = { rows: MergedSkill[]; fetchedAt: number };

type SkillFilePayload = { relPath: string; content: string; mode?: number };

type ContentStatus = "loading" | "done" | "error";
type ContentEntry = { status: ContentStatus; markdown: string; error: string | null; fetchedAt: number };

export function skillContentKey(name: string, scope: Scope, folder: string, remoteHost: string | null): string {
  return `${scope}|${folder}|${remoteHost ?? ""}|${name}`;
}

type State = {
  rows: MergedSkill[];
  status: "idle" | "loading" | "done" | "error";
  error: string | null;
  currentKey: string | null;
  cache: Record<string, CacheEntry>;
  // Recency order, most-recently-used first; parallel to `cache`'s keys.
  cacheOrder: string[];
  content: Record<string, ContentEntry>;
  view: (workspaceId: string, folder: string, remoteHost: string | null) => Promise<void>;
  refresh: (workspaceId: string, folder: string, remoteHost: string | null) => Promise<void>;
  loadContent: (name: string, scope: Scope, folder: string, remoteHost: string | null) => Promise<void>;
};

function readLocal(folder: string, remoteHost: string | null): Promise<LocalSkill[]> {
  return remoteHost
    ? invokeList<LocalSkill>("read_remote_skills", { host: remoteHost, folder })
    : invokeList<LocalSkill>("read_local_skills", { folder });
}

function readSkillTree(name: string, scope: Scope, folder: string, remoteHost: string | null): Promise<SkillFilePayload[]> {
  return remoteHost
    ? invokeList<SkillFilePayload>("read_remote_skill_tree", { host: remoteHost, folder, scope, name })
    : invokeList<SkillFilePayload>("read_local_skill_tree", { folder, scope, name });
}

function decodeBase64Utf8(base64: string): string {
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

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
  return readLocal(folder, remoteHost)
    .then((local) => {
      const rows = mergeSkills(local);
      const entry: CacheEntry = { rows, fetchedAt: Date.now() };
      set((s) => {
        const cache = { ...s.cache, [key]: entry };
        const { kept, evicted } = evictBeyondCap(bumpRecency(s.cacheOrder, key), CACHE_CAP);
        for (const k of evicted) delete cache[k];
        return {
          cache,
          cacheOrder: kept,
          ...(s.currentKey === key ? { rows, status: "done", error: null } : {}),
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
  cache: {},
  cacheOrder: [],
  content: {},

  view: async (_workspaceId, folder, remoteHost) => {
    const key = `${folder}|${remoteHost ?? ""}`;
    const entry = get().cache[key];
    if (entry) {
      set((s) => ({
        currentKey: key,
        rows: entry.rows,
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

  loadContent: async (name, scope, folder, remoteHost) => {
    const key = skillContentKey(name, scope, folder, remoteHost);
    const existing = get().content[key];
    // A prior error is always retried (there's no other affordance to retry
    // it), and a stale success — e.g. the user edited SKILL.md via "Open in
    // editor" and came back — is re-fetched, same TTL as the row cache above.
    if (existing && existing.status !== "error" && Date.now() - existing.fetchedAt < SKILLS_TTL) return;
    set((s) => ({ content: { ...s.content, [key]: { status: "loading", markdown: "", error: null, fetchedAt: Date.now() } } }));
    try {
      const files = await readSkillTree(name, scope, folder, remoteHost);
      const file = files.find((f) => f.relPath === "SKILL.md");
      const markdown = file ? stripFrontmatter(decodeBase64Utf8(file.content)) : "";
      set((s) => ({ content: { ...s.content, [key]: { status: "done", markdown, error: null, fetchedAt: Date.now() } } }));
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      set((s) => ({ content: { ...s.content, [key]: { status: "error", markdown: "", error, fetchedAt: Date.now() } } }));
    }
  },
}));
