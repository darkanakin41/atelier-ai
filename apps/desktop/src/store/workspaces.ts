import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import type { AgentId } from "@/lib/agents";
import { useBackend } from "./backend";
import type { BackendClient, BackendWorkspace } from "@/lib/backendClient";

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

export type Session = {
  sessionId: string;
  kind: "agent" | "terminal";
  status: "running" | "waiting" | "exited";
  name?: string;
  epoch?: number;
};

export type SplitDirection = "horizontal" | "vertical";

export type WorkspaceLayout = {
  sessions: Session[];
  direction: SplitDirection;
  activeSessionId: string;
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
const PENDING_KEY = "workspace-pending";
const HISTORY_LIMIT = 20;

const store = new LazyStore(STORE_FILE);

function makeSession(kind: "agent" | "terminal" = "agent"): Session {
  return { sessionId: crypto.randomUUID(), kind, status: "running" };
}

type State = {
  workspaces: Workspace[];
  history: WorkspaceSnapshot[];
  activeId?: string;
  layouts: Record<string, WorkspaceLayout>;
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
  markExited: (workspaceId: string, sessionId: string) => void;
  markWaiting: (workspaceId: string, sessionId: string) => void;
  markRunning: (workspaceId: string, sessionId: string) => void;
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

async function persistLayouts(layouts: Record<string, WorkspaceLayout>) {
  await store.set(LAYOUTS_KEY, layouts);
  await store.save();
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

export const useWorkspaces = create<State>((set, get) => ({
  workspaces: [],
  history: [],
  activeId: undefined,
  layouts: {},
  loaded: false,
  pendingSync: [],

  load: async () => {
    // Load local cache first for immediate display
    const cached = (await store.get<Workspace[]>(CACHE_KEY)) ?? [];
    const history = (await store.get<WorkspaceSnapshot[]>(HISTORY_KEY)) ?? [];
    const savedLayouts = (await store.get<Record<string, WorkspaceLayout>>(LAYOUTS_KEY)) ?? {};
    const pending = (await store.get<string[]>(PENDING_KEY)) ?? [];

    const layouts: Record<string, WorkspaceLayout> = {};
    for (const [id, layout] of Object.entries(savedLayouts)) {
      if (cached.some((w) => w.id === id)) {
        const session = makeSession();
        layouts[id] = {
          sessions: [session],
          direction: layout.direction,
          activeSessionId: session.sessionId,
        };
      }
    }

    set({ workspaces: cached, history, layouts, loaded: true, pendingSync: pending });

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
    const next = get().workspaces.filter((w) => w.id !== id);
    const activeId = get().activeId === id ? undefined : get().activeId;
    const pending = get().pendingSync.filter((p) => p !== id);
    set({ workspaces: next, layouts: remainingLayouts, activeId, pendingSync: pending });
    await persistCache(next);
    await persistLayouts(remainingLayouts);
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
    set((s) => {
      const ws = s.workspaces.find((w) => w.id === id);
      if (!ws) return s;
      const now = Date.now();
      const history = upsertHistory(s.history, { ...ws, lastOpenedAt: now });
      persistHistory(history);
      if (s.layouts[id]) {
        const workspaces = s.workspaces.map((w) =>
          w.id === id ? { ...w, lastOpenedAt: now } : w,
        );
        persistCache(workspaces);
        return { activeId: id, workspaces, history };
      }
      const session = makeSession();
      const layout: WorkspaceLayout = {
        sessions: [session],
        direction: "horizontal",
        activeSessionId: session.sessionId,
      };
      const workspaces = s.workspaces.map((w) =>
        w.id === id ? { ...w, lastOpenedAt: now, sessionCount: (w.sessionCount ?? 0) + 1 } : w,
      );
      persistCache(workspaces);
      return { activeId: id, workspaces, history, layouts: { ...s.layouts, [id]: layout } };
    });
    void persistLayouts(get().layouts);
  },

  deactivate: () => set({ activeId: undefined }),

  addSession: (workspaceId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session = makeSession();
      const workspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: (w.sessionCount ?? 0) + 1 } : w,
      );
      persistCache(workspaces);
      return {
        workspaces,
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: [...layout.sessions, session],
            activeSessionId: session.sessionId,
          },
        },
      };
    });
    void persistLayouts(get().layouts);
  },

  addTerminalSession: (workspaceId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session = makeSession("terminal");
      const workspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: (w.sessionCount ?? 0) + 1 } : w,
      );
      persistCache(workspaces);
      return {
        workspaces,
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: [...layout.sessions, session],
            activeSessionId: session.sessionId,
          },
        },
      };
    });
    void persistLayouts(get().layouts);
  },

  closeSession: (workspaceId, sessionId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const sessions = layout.sessions.filter((s) => s.sessionId !== sessionId);
      if (sessions.length === 0) {
        const { [workspaceId]: _gone, ...rest } = s.layouts;
        return { layouts: rest };
      }
      const activeSessionId =
        layout.activeSessionId === sessionId
          ? sessions[sessions.length - 1].sessionId
          : layout.activeSessionId;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: { ...layout, sessions, activeSessionId },
        },
      };
    });
    void persistLayouts(get().layouts);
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
  },

  setDirection: (workspaceId, direction) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: { ...s.layouts, [workspaceId]: { ...layout, direction } },
      };
    });
  },

  reorderSessions: (workspaceId, activeId, overId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const from = layout.sessions.findIndex((s) => s.sessionId === activeId);
      const to = layout.sessions.findIndex((s) => s.sessionId === overId);
      if (from === -1 || to === -1 || from === to) return s;
      const sessions = [...layout.sessions];
      const [moved] = sessions.splice(from, 1);
      sessions.splice(to, 0, moved);
      return {
        layouts: { ...s.layouts, [workspaceId]: { ...layout, sessions } },
      };
    });
  },

  markExited: (workspaceId, sessionId) => {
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
                ? { ...session, status: "exited" as const }
                : session,
            ),
          },
        },
      };
    });
  },

  markWaiting: (workspaceId, sessionId) => {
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
                ? { ...session, status: "waiting" as const }
                : session,
            ),
          },
        },
      };
    });
  },

  markRunning: (workspaceId, sessionId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: layout.sessions.map((session) =>
              session.sessionId === sessionId && session.status === "waiting"
                ? { ...session, status: "running" as const }
                : session,
            ),
          },
        },
      };
    });
  },

  renameSession: (workspaceId, sessionId, name) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return {
        layouts: {
          ...s.layouts,
          [workspaceId]: {
            ...layout,
            sessions: layout.sessions.map((sess) =>
              sess.sessionId === sessionId ? { ...sess, name: name || undefined } : sess,
            ),
          },
        },
      };
    });
    void persistLayouts(get().layouts);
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
                ? { ...sess, epoch: (sess.epoch ?? 0) + 1, status: "running" as const }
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
