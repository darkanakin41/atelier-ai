import { create, type StoreApi } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import type { AgentId } from "@/lib/agents";
import { useBackend } from "./backend";
import type { BackendClient, BackendWorkspace } from "@/lib/backendClient";
import { reduceStatus, type SessionEvent } from "@/lib/sessionStatus";
import { toBlueprint, rehydrate, type RestorableLayout } from "@/lib/sessionRestore";
import type { Session, SplitDirection, WorkspaceLayout } from "@/lib/workspaceTypes";
import { appendSize, removeSize, resizeAt, normalize } from "@/lib/paneSizes";

// A pane can't be dragged smaller than this — keeps a terminal usable.
const MIN_PANE_PX = 120;

export type { Session, SplitDirection, WorkspaceLayout };

export type Workspace = {
  id: string;
  name: string;
  folder: string;
  agentId: AgentId;
  remoteHost?: string;
  env?: Record<string, string>;
  createdAt: number;
  lastOpenedAt?: number;
  sessionCount: number;
};

export type WorkspaceSnapshot = {
  id: string;
  name: string;
  folder: string;
  agentId: AgentId;
  remoteHost?: string;
  lastOpenedAt: number;
};

const STORE_FILE = "workspaces.json";
const CACHE_KEY = "workspaces";
const HISTORY_KEY = "workspace-history";
const LAYOUTS_KEY = "workspace-layouts";
const SAVED_KEY = "saved-sessions";
const PENDING_KEY = "workspace-pending";
const HISTORY_LIMIT = 20;
const LAYOUT_PERSIST_DEBOUNCE_MS = 800;

const store = new LazyStore(STORE_FILE);

function makeSession(kind: "agent" | "terminal" = "agent"): Session {
  return { sessionId: crypto.randomUUID(), kind, status: "working" };
}

type State = {
  workspaces: Workspace[];
  history: WorkspaceSnapshot[];
  activeId?: string;
  layouts: Record<string, WorkspaceLayout>;
  restorable: Record<string, RestorableLayout>;
  loaded: boolean;
  pendingSync: string[];

  load: () => Promise<void>;
  probe: () => Promise<void>;
  create: (input: { name: string; folder: string; agentId: AgentId; remoteHost?: string; env?: Record<string, string> }) => Promise<string>;
  rename: (id: string, name: string) => Promise<void>;
  updateEnv: (workspaceId: string, env: Record<string, string>) => Promise<void>;
  updateAgent: (workspaceId: string, agentId: AgentId) => Promise<void>;
  remove: (id: string) => Promise<void>;

  open: (id: string) => void;
  deactivate: () => void;
  addSession: (workspaceId: string) => void;
  addTerminalSession: (workspaceId: string) => void;
  closeSession: (workspaceId: string, sessionId: string) => void;
  focusSession: (workspaceId: string, sessionId: string) => void;
  setDirection: (workspaceId: string, direction: SplitDirection) => void;
  reorderSessions: (workspaceId: string, activeId: string, overId: string) => void;
  resizePane: (workspaceId: string, index: number, deltaPx: number, containerPx: number) => void;
  applySessionEvent: (workspaceId: string, sessionId: string, event: SessionEvent) => void;
  renameSession: (workspaceId: string, sessionId: string, name: string) => void;
  resetSession: (workspaceId: string, sessionId: string) => void;
};

function fromBackend(bw: BackendWorkspace, local?: Workspace): Workspace {
  return {
    id: bw.id,
    name: bw.name,
    folder: bw.folder,
    agentId: bw.agentId as AgentId,
    remoteHost: bw.remoteHost ?? undefined,
    createdAt: new Date(bw.createdAt).getTime(),
    env: local?.env,
    lastOpenedAt: local?.lastOpenedAt,
    sessionCount: local?.sessionCount ?? 0,
  };
}

function toBackendPatch(ws: Workspace) {
  return {
    name: ws.name,
    folder: ws.folder,
    agentId: ws.agentId,
    remoteHost: ws.remoteHost ?? null,
  };
}

async function persistCache(workspaces: Workspace[]) {
  await store.set(CACHE_KEY, workspaces);
  await store.save();
}

async function persistHistory(history: WorkspaceSnapshot[]) {
  await store.set(HISTORY_KEY, history);
  await store.save();
}

async function persistSessions(
  layouts: Record<string, WorkspaceLayout>,
  restorable: Record<string, RestorableLayout>,
) {
  const saved: Record<string, RestorableLayout> = {};
  for (const id of new Set([...Object.keys(layouts), ...Object.keys(restorable)])) {
    saved[id] = restorable[id] ?? toBlueprint(layouts[id]);
  }
  await store.set(SAVED_KEY, saved);
  await store.save();
}

// High-frequency layout writes (focus on every pane click, resize on every
// mousemove tick) coalesce into one trailing write instead of hitting disk each event.
let layoutPersistTimer: ReturnType<typeof setTimeout> | undefined;
function schedulePersist() {
  if (layoutPersistTimer) clearTimeout(layoutPersistTimer);
  layoutPersistTimer = setTimeout(() => {
    const { layouts, restorable } = useWorkspaces.getState();
    void persistSessions(layouts, restorable);
  }, LAYOUT_PERSIST_DEBOUNCE_MS);
}

function deriveLegacyBlueprints(
  legacy: Record<string, WorkspaceLayout> | undefined,
): Record<string, RestorableLayout> {
  if (!legacy) return {};
  const out: Record<string, RestorableLayout> = {};
  for (const [id, layout] of Object.entries(legacy)) out[id] = toBlueprint(layout);
  return out;
}

async function persistPending(pending: string[]) {
  await store.set(PENDING_KEY, pending);
  await store.save();
}

function upsertHistory(history: WorkspaceSnapshot[], ws: Workspace): WorkspaceSnapshot[] {
  const snapshot: WorkspaceSnapshot = {
    id: ws.id,
    name: ws.name,
    folder: ws.folder,
    agentId: ws.agentId,
    remoteHost: ws.remoteHost,
    lastOpenedAt: Date.now(),
  };
  const filtered = history.filter(
    (h) =>
      h.id !== ws.id &&
      !(h.folder === ws.folder &&
        h.name === ws.name &&
        h.agentId === ws.agentId &&
        (h.remoteHost ?? null) === (ws.remoteHost ?? null)),
  );
  return [snapshot, ...filtered].slice(0, HISTORY_LIMIT);
}

async function syncPending(
  pending: string[],
  workspaces: Workspace[],
  client: BackendClient,
): Promise<string[]> {
  const failed: string[] = [];
  for (const id of pending) {
    const ws = workspaces.find((w) => w.id === id);
    try {
      if (ws) {
        // Try update; if 404 the workspace was never created in backend → create it
        try {
          await client.updateWorkspace(id, toBackendPatch(ws));
        } catch {
          await client.createWorkspace({ id, ...toBackendPatch(ws) });
        }
      } else {
        await client.deleteWorkspace(id);
      }
    } catch {
      failed.push(id);
    }
  }
  return failed;
}

function addSessionOfKind(
  set: StoreApi<State>["setState"],
  workspaceId: string,
  kind: Session["kind"],
) {
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  let nextWorkspaces: Workspace[] | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout) return s;
    const session = makeSession(kind);
    nextWorkspaces = s.workspaces.map((w) =>
      w.id === workspaceId ? { ...w, sessionCount: (w.sessionCount ?? 0) + 1 } : w,
    );
    nextLayouts = {
      ...s.layouts,
      [workspaceId]: {
        ...layout,
        sessions: [...layout.sessions, session],
        activeSessionId: session.sessionId,
        sizes: appendSize(normalize(layout.sizes, layout.sessions.length)),
      },
    };
    return { workspaces: nextWorkspaces, layouts: nextLayouts };
  });
  if (nextWorkspaces) void persistCache(nextWorkspaces);
  if (nextLayouts) void persistSessions(nextLayouts, useWorkspaces.getState().restorable);
}

export const useWorkspaces = create<State>((set, get) => ({
  workspaces: [],
  history: [],
  activeId: undefined,
  layouts: {},
  restorable: {},
  loaded: false,
  pendingSync: [],

  load: async () => {
    // Load local cache first for immediate display
    const cached = (await store.get<Workspace[]>(CACHE_KEY)) ?? [];
    const history = (await store.get<WorkspaceSnapshot[]>(HISTORY_KEY)) ?? [];
    const pending = (await store.get<string[]>(PENDING_KEY)) ?? [];

    const savedSessions =
      (await store.get<Record<string, RestorableLayout>>(SAVED_KEY)) ??
      deriveLegacyBlueprints(await store.get<Record<string, WorkspaceLayout>>(LAYOUTS_KEY));

    const layouts: Record<string, WorkspaceLayout> = {};
    const restorable: Record<string, RestorableLayout> = {};
    for (const [id, bp] of Object.entries(savedSessions)) {
      if (cached.some((w) => w.id === id)) {
        restorable[id] = bp;
        layouts[id] = { sessions: [], direction: bp.direction, activeSessionId: "" };
      }
    }

    set({ workspaces: cached, history, layouts, restorable, loaded: true, pendingSync: pending });

    // Try backend
    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      const backendWs = await client.getWorkspaces();
      markOnline();

      // One-time migration: local has workspaces but backend is empty
      if (backendWs.length === 0 && cached.length > 0) {
        await Promise.all(
          cached.map((ws) =>
            client.createWorkspace({ id: ws.id, ...toBackendPatch(ws) }),
          ),
        );
        set({ pendingSync: [] });
        await persistPending([]);
        return;
      }

      // Sync pending mutations
      if (pending.length > 0) {
        const stillPending = await syncPending(pending, cached, client);
        set({ pendingSync: stillPending });
        await persistPending(stillPending);
      }

      // Merge backend data with local-only fields (env, lastOpenedAt, sessionCount)
      const localById = Object.fromEntries(cached.map((w) => [w.id, w]));
      const merged = backendWs.map((bw) => fromBackend(bw, localById[bw.id]));
      set({ workspaces: merged });
      await persistCache(merged);
    } catch {
      markOffline();
    }
  },

  probe: async () => {
    const { client, online, markOnline, markOffline } = useBackend.getState();
    try {
      await client.health();
      if (!online) {
        markOnline();
        const { pendingSync, workspaces } = get();
        if (pendingSync.length > 0) {
          const stillPending = await syncPending(pendingSync, workspaces, client);
          set({ pendingSync: stillPending });
          await persistPending(stillPending);
        }
      }
    } catch {
      markOffline();
    }
  },

  create: async ({ name, folder, agentId, remoteHost, env }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = {
      id,
      name,
      folder,
      agentId,
      remoteHost,
      env,
      createdAt: Date.now(),
      sessionCount: 0,
    };
    const next = [...get().workspaces, ws];
    set({ workspaces: next });
    await persistCache(next);

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.createWorkspace({ id, ...toBackendPatch(ws) });
      markOnline();
    } catch {
      markOffline();
      const pending = [...get().pendingSync, id];
      set({ pendingSync: pending });
      await persistPending(pending);
    }

    return id;
  },

  rename: async (id, name) => {
    const next = get().workspaces.map((w) => (w.id === id ? { ...w, name } : w));
    const history = get().history.map((h) => (h.id === id ? { ...h, name } : h));
    set({ workspaces: next, history });
    await persistCache(next);
    await persistHistory(history);

    const ws = next.find((w) => w.id === id);
    if (!ws) return;

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.updateWorkspace(id, { name });
      markOnline();
    } catch {
      markOffline();
      const pending = get().pendingSync.includes(id)
        ? get().pendingSync
        : [...get().pendingSync, id];
      set({ pendingSync: pending });
      await persistPending(pending);
    }
  },

  updateEnv: async (workspaceId, env) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, env: Object.keys(env).length ? env : undefined } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },

  updateAgent: async (workspaceId, agentId) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, agentId } : w,
    );
    const history = get().history.map((h) =>
      h.id === workspaceId ? { ...h, agentId } : h,
    );
    set({ workspaces: next, history });
    await persistCache(next);
    await persistHistory(history);

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.updateWorkspace(workspaceId, { agentId });
      markOnline();
    } catch {
      markOffline();
      const pending = get().pendingSync.includes(workspaceId)
        ? get().pendingSync
        : [...get().pendingSync, workspaceId];
      set({ pendingSync: pending });
      await persistPending(pending);
    }
  },

  remove: async (id) => {
    const { [id]: _layout, ...remainingLayouts } = get().layouts;
    const { [id]: _restorable, ...remainingRestorable } = get().restorable;
    const next = get().workspaces.filter((w) => w.id !== id);
    const activeId = get().activeId === id ? undefined : get().activeId;
    const pending = get().pendingSync.filter((p) => p !== id);
    set({ workspaces: next, layouts: remainingLayouts, restorable: remainingRestorable, activeId, pendingSync: pending });
    await persistCache(next);
    await persistSessions(remainingLayouts, remainingRestorable);
    await persistPending(pending);

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.deleteWorkspace(id);
      markOnline();
    } catch {
      markOffline();
      // Workspace no longer exists locally, so syncPending will send a DELETE on reconnect
      const pendingWithDelete = [...pending, id];
      set({ pendingSync: pendingWithDelete });
      await persistPending(pendingWithDelete);
    }
  },

  open: (id) => {
    const s = get();
    const ws = s.workspaces.find((w) => w.id === id);
    if (!ws) return;
    const now = Date.now();
    const history = upsertHistory(s.history, { ...ws, lastOpenedAt: now });
    let workspaces = s.workspaces.map((w) => (w.id === id ? { ...w, lastOpenedAt: now } : w));

    let layout: WorkspaceLayout =
      s.layouts[id] ?? { sessions: [], direction: "horizontal", activeSessionId: "" };
    let restorable = s.restorable;

    if (s.restorable[id] && layout.sessions.length === 0) {
      const bp = s.restorable[id];
      const { sessions, activeSessionId, sizes } = rehydrate(bp);
      layout = { sessions, direction: bp.direction, activeSessionId, sizes };
      const { [id]: _consumed, ...rest } = s.restorable;
      restorable = rest;
      workspaces = workspaces.map((w) => (w.id === id ? { ...w, sessionCount: sessions.length } : w));
    }

    const layouts = { ...s.layouts, [id]: layout };
    set({ activeId: id, workspaces, history, layouts, restorable });
    void persistHistory(history);
    void persistCache(workspaces);
    void persistSessions(layouts, restorable);
  },

  deactivate: () => set({ activeId: undefined }),

  addSession: (workspaceId) => addSessionOfKind(set, workspaceId, "agent"),

  addTerminalSession: (workspaceId) => addSessionOfKind(set, workspaceId, "terminal"),

  closeSession: (workspaceId, sessionId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const removedIndex = layout.sessions.findIndex((s) => s.sessionId === sessionId);
      if (removedIndex === -1) return s;
      const sessions = layout.sessions.filter((s) => s.sessionId !== sessionId);
      if (sessions.length === 0) {
        nextLayouts = {
          ...s.layouts,
          [workspaceId]: { ...layout, sessions: [], activeSessionId: "", sizes: [] },
        };
        return { layouts: nextLayouts };
      }
      const activeSessionId =
        layout.activeSessionId === sessionId
          ? sessions[sessions.length - 1].sessionId
          : layout.activeSessionId;
      nextLayouts = {
        ...s.layouts,
        [workspaceId]: {
          ...layout,
          sessions,
          activeSessionId,
          sizes: removeSize(normalize(layout.sizes, layout.sessions.length), removedIndex),
        },
      };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  focusSession: (workspaceId, sessionId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: { ...layout, activeSessionId: sessionId },
        },
      };
    });
    schedulePersist();
  },

  setDirection: (workspaceId, direction) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, direction } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  reorderSessions: (workspaceId, activeId, overId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const from = layout.sessions.findIndex((s) => s.sessionId === activeId);
      const to = layout.sessions.findIndex((s) => s.sessionId === overId);
      if (from === -1 || to === -1 || from === to) return s;
      const sessions = [...layout.sessions];
      const [moved] = sessions.splice(from, 1);
      sessions.splice(to, 0, moved);
      // Keep sizes positional: move the dragged pane's size the same way.
      const sizes = normalize(layout.sizes, layout.sessions.length);
      const [movedSize] = sizes.splice(from, 1);
      sizes.splice(to, 0, movedSize);
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, sessions, sizes } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  resizePane: (workspaceId, index, deltaPx, containerPx) => {
    if (containerPx <= 0) return;
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const sizes = normalize(layout.sizes, layout.sessions.length);
      const next = resizeAt(sizes, index, deltaPx / containerPx, MIN_PANE_PX / containerPx);
      if (next === sizes) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, sizes: next } };
      return { layouts: nextLayouts };
    });
    // Dragging fires many ticks; coalesce the writes into one trailing persist.
    if (nextLayouts) schedulePersist();
  },

  applySessionEvent: (workspaceId, sessionId, event) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: layout.sessions.map((session) =>
              session.sessionId === sessionId
                ? { ...session, status: reduceStatus(session.status, event, session.kind) }
                : session,
            ),
          },
        },
      };
    });
  },

  renameSession: (workspaceId, sessionId, name) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      nextLayouts = {
        ...s.layouts,
        [workspaceId]: {
          ...layout,
          sessions: layout.sessions.map((sess) =>
            sess.sessionId === sessionId ? { ...sess, name: name || undefined } : sess,
          ),
        },
      };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  resetSession: (workspaceId, sessionId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: layout.sessions.map((sess) =>
              sess.sessionId === sessionId
                ? { ...sess, epoch: (sess.epoch ?? 0) + 1, status: "working" as const }
                : sess,
            ),
          },
        },
      };
    });
  },
}));

export const useActiveWorkspace = () =>
  useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId));

export const useActiveLayout = () =>
  useWorkspaces((s) => (s.activeId ? s.layouts[s.activeId] : undefined));
