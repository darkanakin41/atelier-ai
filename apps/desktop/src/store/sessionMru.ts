import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { boundedPrepend } from "@/lib/keyedBoundedListStore";
import { findLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";
import { sessionAgentId } from "@/lib/sessionAgent";
import { useWorkspaces } from "./workspaces";

// Denormalized: a background workspace may only have a `restorable[id]`
// blueprint, not a live layout, so the palette can't always look up
// name/kind/agent live — they're captured at record time instead.
export type SessionMruEntry = {
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  sessionKind: Session["kind"];
  sessionName?: string;
  agentId: string;
  timestamp: number;
};

const MAX_ENTRIES = 15;
const KEY = "entries";
const store = new LazyStore("session-mru.json");

type State = {
  entries: SessionMruEntry[];
  loaded: boolean;
  load: () => Promise<void>;
  record: (entry: Omit<SessionMruEntry, "timestamp">) => void;
};

export const useSessionMru = create<State>((set, get) => ({
  entries: [],
  loaded: false,

  load: async () => {
    const saved = await getPersisted<SessionMruEntry[]>(store, KEY, []);
    set({ entries: saved, loaded: true });
  },

  // A single global MRU across every workspace, not keyed per-workspace like
  // recentFiles/remoteBrowsePaths — so this uses the shared bounded-list
  // transform directly rather than createKeyedBoundedListStore.
  record: (entry) => {
    const entries = boundedPrepend(get().entries, { ...entry, timestamp: Date.now() }, MAX_ENTRIES, (e) => e.sessionId);
    set({ entries });
    void setPersisted(store, KEY, entries);
  },
}));

useWorkspaces.subscribe(
  (s) => (s.activeId ? [s.activeId, s.layouts[s.activeId]?.activeSessionId] as const : [undefined, undefined] as const),
  ([workspaceId, sessionId]) => {
    if (!workspaceId || !sessionId) return;
    const { workspaces, layouts } = useWorkspaces.getState();
    const ws = workspaces.find((w) => w.id === workspaceId);
    if (!ws) return;
    const leaf = findLeaf(layouts[workspaceId]?.root ?? null, sessionId);
    if (!leaf) return;
    useSessionMru.getState().record({
      workspaceId,
      sessionId,
      workspaceName: ws.name,
      sessionKind: leaf.session.kind,
      sessionName: leaf.session.name,
      agentId: sessionAgentId(leaf.session, ws.agentId),
    });
  },
  { equalityFn: (a, b) => a[0] === b[0] && a[1] === b[1] },
);
