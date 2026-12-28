import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { removeAndPersist } from "@/lib/removeAndPersist";
import { addAndPersist } from "@/lib/addAndPersist";

export type Snippet = {
  id: string;
  name: string;
  text: string;
  // undefined, or a project that is deleted = all projects (see snippetProject).
  projectId?: string;
  createdAt: number;
  lastUsedAt?: number;
};

export type SnippetInput = Pick<Snippet, "name" | "text" | "projectId">;

const KEY = "snippets";
const store = new LazyStore("snippets.json");

type State = {
  snippets: Snippet[];
  loaded: boolean;
  // What the user last typed for each variable. In memory only.
  answers: ReadonlyMap<string, string>;
  load: () => Promise<void>;
  create: (input: SnippetInput) => Promise<void>;
  update: (id: string, input: SnippetInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
  markUsed: (id: string) => Promise<void>;
  rememberAnswers: (answers: ReadonlyMap<string, string>) => void;
};

export const useSnippets = create<State>((set, get) => {
  // A write before a successful load would replace the saved list with a partial one.
  const ensureLoaded = async () => {
    if (!get().loaded) await get().load();
  };

  const patch = async (id: string, changes: Partial<Snippet>) => {
    await ensureLoaded();
    const next = get().snippets.map((s) => (s.id === id ? { ...s, ...changes } : s));
    set({ snippets: next });
    await setPersisted(store, KEY, next);
  };

  return {
    snippets: [],
    loaded: false,
    answers: new Map(),

    load: async () => {
      const snippets = await getPersisted<Snippet[]>(store, KEY, []);
      if (!get().loaded) set({ snippets, loaded: true });
    },

    create: async ({ name, text, projectId }) => {
      await ensureLoaded();
      const snippet: Snippet = { id: crypto.randomUUID(), name: name.trim(), text, projectId, createdAt: Date.now() };
      await addAndPersist(store, KEY, snippet, () => get().snippets, (snippets) => set({ snippets }));
    },

    update: (id, { name, text, projectId }) => patch(id, { name: name.trim(), text, projectId }),

    remove: async (id) => {
      await ensureLoaded();
      const removed = get().snippets.find((s) => s.id === id);
      const next = get().snippets.filter((s) => s.id !== id);
      await removeAndPersist(store, KEY, removed, next, () => get().snippets, (snippets) => set({ snippets }));
    },

    markUsed: (id) => patch(id, { lastUsedAt: Date.now() }),

    rememberAnswers: (answers) => set({ answers: new Map([...get().answers, ...answers]) }),
  };
});
