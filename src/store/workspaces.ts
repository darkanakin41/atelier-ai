import { create } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import type { AgentId } from "@/lib/agents";

export type Workspace = {
  id: string;
  name: string;
  folder: string;
  agentId: AgentId;
  remoteHost?: string;
  createdAt: number;
};

export type Session = {
  sessionId: string;
  status: "running" | "exited";
};

export type SplitDirection = "horizontal" | "vertical";

export type WorkspaceLayout = {
  sessions: Session[];
  direction: SplitDirection;
  activeSessionId: string;
};

const STORE_FILE = "workspaces.json";
const KEY = "workspaces";

const store = new LazyStore(STORE_FILE);

function makeSession(): Session {
  return { sessionId: crypto.randomUUID(), status: "running" };
}

type State = {
  workspaces: Workspace[];
  activeId?: string;
  layouts: Record<string, WorkspaceLayout>;
  loaded: boolean;

  load: () => Promise<void>;
  create: (input: { name: string; folder: string; agentId: AgentId; remoteHost?: string }) => Promise<string>;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;

  open: (id: string) => void;
  addSession: (workspaceId: string) => void;
  closeSession: (workspaceId: string, sessionId: string) => void;
  focusSession: (workspaceId: string, sessionId: string) => void;
  setDirection: (workspaceId: string, direction: SplitDirection) => void;
  reorderSessions: (workspaceId: string, activeId: string, overId: string) => void;
  markExited: (workspaceId: string, sessionId: string) => void;
};

async function persist(workspaces: Workspace[]) {
  await store.set(KEY, workspaces);
  await store.save();
}

export const useWorkspaces = create<State>((set, get) => ({
  workspaces: [],
  activeId: undefined,
  layouts: {},
  loaded: false,

  load: async () => {
    const list = (await store.get<Workspace[]>(KEY)) ?? [];
    set({ workspaces: list, loaded: true });
  },

  create: async ({ name, folder, agentId, remoteHost }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = { id, name, folder, agentId, remoteHost, createdAt: Date.now() };
    const next = [...get().workspaces, ws];
    set({ workspaces: next });
    await persist(next);
    return id;
  },

  rename: async (id, name) => {
    const next = get().workspaces.map((w) => (w.id === id ? { ...w, name } : w));
    set({ workspaces: next });
    await persist(next);
  },

  remove: async (id) => {
    const { [id]: _layout, ...remainingLayouts } = get().layouts;
    const next = get().workspaces.filter((w) => w.id !== id);
    const activeId = get().activeId === id ? undefined : get().activeId;
    set({ workspaces: next, layouts: remainingLayouts, activeId });
    await persist(next);
  },

  open: (id) => {
    set((s) => {
      if (s.layouts[id]) return { activeId: id };
      const session = makeSession();
      const layout: WorkspaceLayout = {
        sessions: [session],
        direction: "horizontal",
        activeSessionId: session.sessionId,
      };
      return { activeId: id, layouts: { ...s.layouts, [id]: layout } };
    });
  },

  addSession: (workspaceId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session = makeSession();
      return {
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
}));
