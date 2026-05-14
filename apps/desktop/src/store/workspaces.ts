import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import type { AgentId } from "@/lib/agents";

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
  status: "running" | "exited";
  name?: string;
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
const KEY = "workspaces";
const HISTORY_KEY = "workspace-history";
const LAYOUTS_KEY = "workspace-layouts";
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

  load: () => Promise<void>;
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
  renameSession: (workspaceId: string, sessionId: string, name: string) => void;
};

async function persist(workspaces: Workspace[]) {
  await store.set(KEY, workspaces);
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

export const useWorkspaces = create<State>((set, get) => ({
  workspaces: [],
  history: [],
  activeId: undefined,
  layouts: {},
  loaded: false,

  load: async () => {
    const raw = (await store.get<Workspace[]>(KEY)) ?? [];
    const list = raw.map((w) => ({ ...w, sessionCount: w.sessionCount ?? 0 }));
    const history = (await store.get<WorkspaceSnapshot[]>(HISTORY_KEY)) ?? [];
    const savedLayouts = (await store.get<Record<string, WorkspaceLayout>>(LAYOUTS_KEY)) ?? {};

    // Restore a single fresh session per previously-open workspace.
    // Sessions can't survive a restart (PTY is gone), so we create new ones.
    const layouts: Record<string, WorkspaceLayout> = {};
    for (const [id, layout] of Object.entries(savedLayouts)) {
      if (list.some((w) => w.id === id)) {
        const session = makeSession();
        layouts[id] = {
          sessions: [session],
          direction: layout.direction,
          activeSessionId: session.sessionId,
        };
      }
    }

    set({ workspaces: list, history, layouts, loaded: true });
  },

  create: async ({ name, folder, agentId, remoteHost, env }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = { id, name, folder, agentId, remoteHost, env, createdAt: Date.now(), sessionCount: 0 };
    const next = [...get().workspaces, ws];
    set({ workspaces: next });
    await persist(next);
    return id;
  },

  rename: async (id, name) => {
    const next = get().workspaces.map((w) => (w.id === id ? { ...w, name } : w));
    const history = get().history.map((h) => (h.id === id ? { ...h, name } : h));
    set({ workspaces: next, history });
    await persist(next);
    await persistHistory(history);
  },

  updateEnv: async (workspaceId, env) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, env: Object.keys(env).length ? env : undefined } : w,
    );
    set({ workspaces: next });
    await persist(next);
  },

  updateAgent: async (workspaceId, agentId) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, agentId } : w,
    );
    const history = get().history.map((h) =>
      h.id === workspaceId ? { ...h, agentId } : h,
    );
    set({ workspaces: next, history });
    await persist(next);
    await persistHistory(history);
  },

  remove: async (id) => {
    const { [id]: _layout, ...remainingLayouts } = get().layouts;
    const next = get().workspaces.filter((w) => w.id !== id);
    const activeId = get().activeId === id ? undefined : get().activeId;
    set({ workspaces: next, layouts: remainingLayouts, activeId });
    await persist(next);
    await persistLayouts(remainingLayouts);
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
        persist(workspaces);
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
      persist(workspaces);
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
      persist(workspaces);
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
      persist(workspaces);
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
}));

export const useActiveWorkspace = () =>
  useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId));

export const useActiveLayout = () =>
  useWorkspaces((s) => (s.activeId ? s.layouts[s.activeId] : undefined));
