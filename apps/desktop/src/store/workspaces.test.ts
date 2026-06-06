import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const { mockGet, mockSet, mockSave } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

const { mockClient, mockMarkOnline, mockMarkOffline } = vi.hoisted(() => ({
  mockClient: {
    health: vi.fn(),
    getWorkspaces: vi.fn(),
    createWorkspace: vi.fn(),
    updateWorkspace: vi.fn(),
    deleteWorkspace: vi.fn(),
  },
  mockMarkOnline: vi.fn(),
  mockMarkOffline: vi.fn(),
}));

const mockBackendState = { client: mockClient, online: false, markOnline: mockMarkOnline, markOffline: mockMarkOffline };

vi.mock("./backend", () => ({
  useBackend: { getState: () => mockBackendState },
  getBackendClient: () => mockClient,
  isOnline: () => mockBackendState.online,
}));

const { useWorkspaces, useActiveWorkspace, useActiveLayout } = await import("./workspaces");

const sessionStatusOf = (wsId: string, sid: string) =>
  useWorkspaces.getState().layouts[wsId].sessions.find((s) => s.sessionId === sid)?.status;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function reset() {
  useWorkspaces.setState({
    workspaces: [],
    history: [],
    activeId: undefined,
    layouts: {},
    restorable: {},
    loaded: false,
    pendingSync: [],
  } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
}

function seedStore(data: Record<string, unknown>) {
  mockGet.mockImplementation((key: string) => Promise.resolve(data[key] ?? null));
  mockClient.getWorkspaces.mockRejectedValue(new Error("offline"));
}

function lastSavedSessions() {
  const call = [...mockSet.mock.calls].reverse().find(([k]) => k === "saved-sessions");
  return call ? call[1] : undefined;
}

function makeWs(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude" as const,
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  };
}

function makeBackendWs(id = crypto.randomUUID()) {
  return {
    id,
    name: "Backend WS",
    folder: "/srv/project",
    agentId: "claude",
    remoteHost: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

beforeEach(() => {
  reset();
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
  mockClient.health.mockReset();
  mockClient.getWorkspaces.mockReset();
  mockClient.createWorkspace.mockReset();
  mockClient.updateWorkspace.mockReset();
  mockClient.deleteWorkspace.mockReset();
  mockMarkOnline.mockReset();
  mockMarkOffline.mockReset();
  mockBackendState.online = false;
});

// --- load() ---

describe("useWorkspaces.load", () => {
  it("loads from local cache immediately and sets loaded=true", async () => {
    const cached = [makeWs()];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([]);

    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().loaded).toBe(true);
  });

  it("merges backend workspaces with local env/sessionCount", async () => {
    const id = crypto.randomUUID();
    const cached = [makeWs({ id, env: { FOO: "bar" }, sessionCount: 3 })];
    const bw = makeBackendWs(id);
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([bw]);

    await useWorkspaces.getState().load();

    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id);
    expect(ws?.name).toBe(bw.name);
    expect(ws?.env).toEqual({ FOO: "bar" });
    expect(ws?.sessionCount).toBe(3);
    expect(mockMarkOnline).toHaveBeenCalled();
  });

  it("falls back to local cache when backend is unreachable", async () => {
    const cached = [makeWs()];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockRejectedValue(new Error("ECONNREFUSED"));

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().workspaces).toHaveLength(1);
    expect(mockMarkOffline).toHaveBeenCalled();
  });

  it("migrates local workspaces to empty backend on first connect", async () => {
    const cached = [makeWs({ id: "fixed-id" })];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([]);
    mockClient.createWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().load();

    expect(mockClient.createWorkspace).toHaveBeenCalledTimes(1);
    expect(mockClient.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ id: "fixed-id" }),
    );
  });

  it("flushes pending sync queue on load when backend is reachable", async () => {
    const id = crypto.randomUUID();
    const cached = [makeWs({ id })];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      if (key === "workspace-pending") return Promise.resolve([id]);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([makeBackendWs(id)]);
    mockClient.updateWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().load();

    expect(mockClient.updateWorkspace).toHaveBeenCalledWith(id, expect.any(Object));
    expect(useWorkspaces.getState().pendingSync).toHaveLength(0);
  });

  it("load() reads saved-sessions into restorable without mounting sessions", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": { w1: { sessions: [{ kind: "agent", name: "build" }], direction: "vertical", activeIndex: 0 } },
    });
    await useWorkspaces.getState().load();
    const s = useWorkspaces.getState();
    expect(s.restorable.w1).toEqual({ sessions: [{ kind: "agent", name: "build" }], direction: "vertical", activeIndex: 0 });
    expect(s.layouts.w1.sessions).toEqual([]);
    expect(s.layouts.w1.direction).toBe("vertical");
  });

  it("load() with neither saved-sessions nor workspace-layouts yields empty restorable and layouts", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    });
    await useWorkspaces.getState().load();
    const s = useWorkspaces.getState();
    expect(s.restorable).toEqual({});
    expect(s.layouts).toEqual({});
  });

  it("load() migrates a legacy workspace-layouts blueprint when saved-sessions is absent", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "workspace-layouts": { w1: { sessions: [{ sessionId: "x", kind: "agent", status: "blocked" }], direction: "horizontal", activeSessionId: "x" } },
    });
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().restorable.w1).toEqual({ sessions: [{ kind: "agent", name: undefined }], direction: "horizontal", activeIndex: 0 });
  });
});

// --- probe() ---

describe("useWorkspaces.probe", () => {
  it("marks online when health check succeeds", async () => {
    mockClient.health.mockResolvedValue({ status: "ok" });
    await useWorkspaces.getState().probe();
    expect(mockMarkOnline).toHaveBeenCalled();
  });

  it("marks offline when health check fails", async () => {
    mockClient.health.mockRejectedValue(new Error("down"));
    await useWorkspaces.getState().probe();
    expect(mockMarkOffline).toHaveBeenCalled();
  });

  it("syncs pending mutations when transitioning from offline to online", async () => {
    const id = crypto.randomUUID();
    useWorkspaces.setState({
      workspaces: [makeWs({ id })],
      pendingSync: [id],
    } as Parameters<typeof useWorkspaces.setState>[0]);
    mockBackendState.online = false;
    mockClient.health.mockResolvedValue({ status: "ok" });
    mockClient.updateWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().probe();

    expect(mockClient.updateWorkspace).toHaveBeenCalledWith(id, expect.any(Object));
    expect(useWorkspaces.getState().pendingSync).toHaveLength(0);
  });

  it("does not sync if already online", async () => {
    mockBackendState.online = true;
    const id = crypto.randomUUID();
    useWorkspaces.setState({ pendingSync: [id] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.health.mockResolvedValue({ status: "ok" });

    await useWorkspaces.getState().probe();

    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });
});

// --- create() ---

describe("useWorkspaces.create", () => {
  it("adds workspace to state and returns its id", async () => {
    mockClient.createWorkspace.mockResolvedValue({});
    const id = await useWorkspaces.getState().create({
      name: "New WS",
      folder: "/tmp/ws",
      agentId: "claude",
    });
    expect(useWorkspaces.getState().workspaces).toHaveLength(1);
    expect(useWorkspaces.getState().workspaces[0].id).toBe(id);
  });

  it("posts to backend when online", async () => {
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude" });
    expect(mockClient.createWorkspace).toHaveBeenCalledTimes(1);
    expect(mockMarkOnline).toHaveBeenCalled();
  });

  it("queues workspace id in pendingSync when backend is unreachable", async () => {
    mockClient.createWorkspace.mockRejectedValue(new Error("offline"));
    const id = await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude" });
    expect(useWorkspaces.getState().pendingSync).toContain(id);
    expect(mockMarkOffline).toHaveBeenCalled();
  });
});

// --- rename() ---

describe("useWorkspaces.rename", () => {
  it("updates workspace name in state", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().rename("ws-1", "Renamed");
    expect(useWorkspaces.getState().workspaces[0].name).toBe("Renamed");
  });

  it("patches name on backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().rename("ws-1", "Renamed");
    expect(mockClient.updateWorkspace).toHaveBeenCalledWith("ws-1", { name: "Renamed" });
  });

  it("adds to pendingSync when backend is unreachable", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().rename("ws-1", "Renamed");
    expect(useWorkspaces.getState().pendingSync).toContain("ws-1");
  });
});

// --- updateEnv() ---

describe("useWorkspaces.updateEnv", () => {
  it("updates env locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateEnv("ws-1", { KEY: "value" });

    expect(useWorkspaces.getState().workspaces[0].env).toEqual({ KEY: "value" });
    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });

  it("clears env when an empty object is passed", async () => {
    const ws = makeWs({ id: "ws-1", env: { A: "1" } });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateEnv("ws-1", {});
    expect(useWorkspaces.getState().workspaces[0].env).toBeUndefined();
  });
});

// --- updateAgent() ---

describe("useWorkspaces.updateAgent", () => {
  it("updates agentId in state and patches backend", async () => {
    const ws = makeWs({ id: "ws-1", agentId: "claude" as const });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().updateAgent("ws-1", "claude");
    expect(useWorkspaces.getState().workspaces[0].agentId).toBe("claude");
    expect(mockClient.updateWorkspace).toHaveBeenCalledWith("ws-1", { agentId: "claude" });
  });

  it("calls markOffline when backend rejects", async () => {
    const ws = makeWs({ id: "ws-1", agentId: "claude" as const });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().updateAgent("ws-1", "claude");
    expect(mockMarkOffline).toHaveBeenCalled();
  });

  it("adds workspaceId to pendingSync when backend rejects", async () => {
    const ws = makeWs({ id: "ws-1", agentId: "claude" as const });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().updateAgent("ws-1", "claude");
    expect(useWorkspaces.getState().pendingSync).toContain("ws-1");
  });

  it("does not duplicate workspaceId in pendingSync when already pending", async () => {
    const ws = makeWs({ id: "ws-1", agentId: "claude" as const });
    useWorkspaces.setState({
      workspaces: [ws],
      pendingSync: ["ws-1"],
    } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.updateWorkspace.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().updateAgent("ws-1", "claude");
    const pending = useWorkspaces.getState().pendingSync;
    expect(pending.filter((id) => id === "ws-1")).toHaveLength(1);
  });
});

// --- remove() ---

describe("useWorkspaces.remove", () => {
  it("removes workspace from state and calls DELETE on backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("ws-1");
    expect(useWorkspaces.getState().workspaces).toHaveLength(0);
    expect(mockClient.deleteWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("clears activeId when the active workspace is removed", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("ws-1");
    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("queues delete in pendingSync when backend is unreachable", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().remove("ws-1");
    expect(useWorkspaces.getState().pendingSync).toContain("ws-1");
  });
});

// --- open() rehydrate ---

describe("useWorkspaces.open rehydrate", () => {
  it("open() rehydrates the workspace's blueprint once and consumes it", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": { w1: { sessions: [{ kind: "agent", name: "build" }, { kind: "terminal" }], direction: "vertical", activeIndex: 1 } },
    });
    await useWorkspaces.getState().load();
    useWorkspaces.getState().open("w1");
    const s = useWorkspaces.getState();
    expect(s.layouts.w1.sessions).toHaveLength(2);
    expect(s.layouts.w1.sessions[0].status).toBe("working");
    expect(s.layouts.w1.sessions[0].name).toBe("build");
    expect(s.layouts.w1.direction).toBe("vertical");
    expect(s.layouts.w1.activeSessionId).toBe(s.layouts.w1.sessions[1].sessionId);
    expect(s.restorable.w1).toBeUndefined();
    expect(s.workspaces.find((w) => w.id === "w1")!.sessionCount).toBe(2);
  });

  it("a second open() in the same session does not duplicate panes or re-rehydrate", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": { w1: { sessions: [{ kind: "agent" }, { kind: "terminal" }], direction: "horizontal", activeIndex: 0 } },
    });
    await useWorkspaces.getState().load();

    useWorkspaces.getState().open("w1");
    const afterFirst = useWorkspaces.getState();
    expect(afterFirst.restorable.w1).toBeUndefined();
    const idsAfterFirst = afterFirst.layouts.w1.sessions.map((s) => s.sessionId);

    useWorkspaces.getState().open("w1");
    const afterSecond = useWorkspaces.getState();
    const idsAfterSecond = afterSecond.layouts.w1.sessions.map((s) => s.sessionId);

    expect(idsAfterSecond).toEqual(idsAfterFirst);
    expect(afterSecond.restorable.w1).toBeUndefined();
  });

  it("persistSessions keeps an un-opened workspace's blueprint intact", async () => {
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "w2", name: "W2", folder: "/w2", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      "saved-sessions": {
        w1: { sessions: [{ kind: "agent" }], direction: "horizontal", activeIndex: 0 },
        w2: { sessions: [{ kind: "agent", name: "keep" }], direction: "vertical", activeIndex: 0 },
      },
    });
    await useWorkspaces.getState().load();
    useWorkspaces.getState().open("w1");
    const written = lastSavedSessions();
    expect(written.w2).toEqual({ sessions: [{ kind: "agent", name: "keep" }], direction: "vertical", activeIndex: 0 });
  });
});

// --- open() + session actions ---

describe("useWorkspaces.open", () => {
  it("sets activeId and creates an empty layout with no session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    expect(useWorkspaces.getState().activeId).toBe("ws-1");
    expect(useWorkspaces.getState().layouts["ws-1"]).toBeDefined();
    expect(useWorkspaces.getState().layouts["ws-1"].sessions).toEqual([]);
    expect(useWorkspaces.getState().layouts["ws-1"].activeSessionId).toBe("");
  });

  it("does nothing for unknown id", () => {
    useWorkspaces.getState().open("ghost");
    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("re-opening a workspace with an existing layout does not create a new session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    const sessionCountAfterFirst = useWorkspaces.getState().layouts["ws-1"].sessions.length;

    useWorkspaces.getState().open("ws-1");
    const sessionCountAfterSecond = useWorkspaces.getState().layouts["ws-1"].sessions.length;

    expect(sessionCountAfterSecond).toBe(sessionCountAfterFirst);
  });

  it("re-opening a workspace updates lastOpenedAt", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    const firstOpenedAt = useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1")?.lastOpenedAt;

    await new Promise((r) => setTimeout(r, 1));

    useWorkspaces.getState().open("ws-1");
    const secondOpenedAt = useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1")?.lastOpenedAt;

    expect(secondOpenedAt).toBeGreaterThanOrEqual(firstOpenedAt ?? 0);
    expect(secondOpenedAt).toBeDefined();
  });
});

describe("useWorkspaces.deactivate", () => {
  it("clears activeId", () => {
    useWorkspaces.setState({ activeId: "ws-1" } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().deactivate();
    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });
});

describe("session actions", () => {
  function openedState() {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    return useWorkspaces.getState().layouts["ws-1"].sessions[0].sessionId;
  }

  it("addSession adds a second session and focuses it", () => {
    openedState();
    useWorkspaces.getState().addSession("ws-1");
    expect(useWorkspaces.getState().layouts["ws-1"].sessions).toHaveLength(2);
    const layout = useWorkspaces.getState().layouts["ws-1"];
    expect(layout.activeSessionId).toBe(layout.sessions[1].sessionId);
  });

  it("addTerminalSession adds a terminal-kind session", () => {
    openedState();
    useWorkspaces.getState().addTerminalSession("ws-1");
    const layout = useWorkspaces.getState().layouts["ws-1"];
    const last = layout.sessions[layout.sessions.length - 1];
    expect(last.kind).toBe("terminal");
  });

  it("closeSession removes the session", () => {
    const sid = openedState();
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().closeSession("ws-1", sid);
    const sessions = useWorkspaces.getState().layouts["ws-1"].sessions;
    expect(sessions.find((s) => s.sessionId === sid)).toBeUndefined();
  });

  it("closeSession keeps the layout empty when last session is closed", () => {
    const sid = openedState();
    useWorkspaces.getState().closeSession("ws-1", sid);
    const layout = useWorkspaces.getState().layouts["ws-1"];
    expect(layout).toBeDefined();
    expect(layout.sessions).toEqual([]);
    expect(layout.activeSessionId).toBe("");
  });

  it("addSession works after closing the last session", () => {
    const sid = openedState();
    useWorkspaces.getState().closeSession("ws-1", sid);
    useWorkspaces.getState().addSession("ws-1");
    const layout = useWorkspaces.getState().layouts["ws-1"];
    expect(layout.sessions).toHaveLength(1);
    expect(layout.activeSessionId).toBe(layout.sessions[0].sessionId);
  });

  it("applySessionEvent(exited) marks session status as exited", () => {
    const sid = openedState();
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "exited");
    expect(sessionStatusOf("ws-1", sid)).toBe("exited");
  });

  it("applySessionEvent(blocked) marks session status as blocked", () => {
    const sid = openedState();
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "blocked");
    expect(sessionStatusOf("ws-1", sid)).toBe("blocked");
  });

  it("applySessionEvent(submitted) from blocked resets to working", () => {
    const sid = openedState();
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "submitted");
    expect(sessionStatusOf("ws-1", sid)).toBe("working");
  });

  it("applySessionEvent does not change an exited session (except started)", () => {
    const sid = openedState();
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "exited");
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "submitted");
    expect(sessionStatusOf("ws-1", sid)).toBe("exited");
  });

  it("applySessionEvent drives status through the reducer", () => {
    const sid = openedState();
    const store = useWorkspaces.getState();

    store.applySessionEvent("ws-1", sid, "blocked");
    expect(sessionStatusOf("ws-1", sid)).toBe("blocked");

    store.applySessionEvent("ws-1", sid, "submitted");
    expect(sessionStatusOf("ws-1", sid)).toBe("working");

    store.applySessionEvent("ws-1", sid, "done");
    expect(sessionStatusOf("ws-1", sid)).toBe("done");

    store.applySessionEvent("ws-1", sid, "focused");
    expect(sessionStatusOf("ws-1", sid)).toBe("idle");
  });

  it("renameSession sets the session name", () => {
    const sid = openedState();
    useWorkspaces.getState().renameSession("ws-1", sid, "my tab");
    const session = useWorkspaces.getState().layouts["ws-1"].sessions.find(
      (s) => s.sessionId === sid,
    );
    expect(session?.name).toBe("my tab");
  });

  it("focusSession updates activeSessionId", () => {
    openedState();
    useWorkspaces.getState().addSession("ws-1");
    const sessions = useWorkspaces.getState().layouts["ws-1"].sessions;
    useWorkspaces.getState().focusSession("ws-1", sessions[0].sessionId);
    expect(useWorkspaces.getState().layouts["ws-1"].activeSessionId).toBe(sessions[0].sessionId);
  });

  it("setDirection updates the layout direction", () => {
    openedState();
    useWorkspaces.getState().setDirection("ws-1", "vertical");
    expect(useWorkspaces.getState().layouts["ws-1"].direction).toBe("vertical");
  });

  it("resetSession bumps the session epoch and restores working status", () => {
    const sid = openedState();
    useWorkspaces.getState().applySessionEvent("ws-1", sid, "exited");
    useWorkspaces.getState().resetSession("ws-1", sid);
    const session = useWorkspaces.getState().layouts["ws-1"].sessions.find(
      (s) => s.sessionId === sid,
    );
    expect(session?.epoch).toBe(1);
    expect(session?.status).toBe("working");
  });

  it("resetSession increments the epoch on each call", () => {
    const sid = openedState();
    useWorkspaces.getState().resetSession("ws-1", sid);
    useWorkspaces.getState().resetSession("ws-1", sid);
    const session = useWorkspaces.getState().layouts["ws-1"].sessions.find(
      (s) => s.sessionId === sid,
    );
    expect(session?.epoch).toBe(2);
  });

  it("resetSession only touches the target session", () => {
    const sid = openedState();
    useWorkspaces.getState().addSession("ws-1");
    const other = useWorkspaces.getState().layouts["ws-1"].sessions.find(
      (s) => s.sessionId !== sid,
    )!;
    useWorkspaces.getState().resetSession("ws-1", sid);
    const otherAfter = useWorkspaces.getState().layouts["ws-1"].sessions.find(
      (s) => s.sessionId === other.sessionId,
    );
    expect(otherAfter?.epoch).toBeUndefined();
  });
});

describe("persist side effects", () => {
  function setLastCallFor(key: string) {
    const call = [...mockSet.mock.calls].reverse().find(([k]) => k === key);
    return call ? call[1] : undefined;
  }

  it("open persists layouts, history, and cache", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    await Promise.resolve();

    const keys = mockSet.mock.calls.map(([k]) => k);
    expect(keys).toContain("saved-sessions");
    expect(keys).toContain("workspace-history");
    expect(keys).toContain("workspaces");
    expect(mockSave).toHaveBeenCalled();

    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"]).toEqual(
      expect.objectContaining({ sessions: [], direction: "horizontal", activeIndex: -1 }),
    );

    const history = setLastCallFor("workspace-history");
    expect(history).toHaveLength(1);
    expect(history[0]).toEqual(expect.objectContaining({ id: "ws-1" }));

    const cache = setLastCallFor("workspaces");
    expect(cache[0]).toEqual(expect.objectContaining({ id: "ws-1" }));
    expect(cache[0].lastOpenedAt).toBeDefined();
  });

  it("addSession persists the updated layouts with the new agent session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().addSession("ws-1");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].sessions).toHaveLength(1);
    expect(saved["ws-1"].sessions[0].kind).toBe("agent");
    expect(saved["ws-1"].activeIndex).toBe(0);
  });

  it("addTerminalSession persists the updated layouts with the new terminal session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().addTerminalSession("ws-1");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].sessions).toHaveLength(1);
    expect(saved["ws-1"].sessions[0].kind).toBe("terminal");
  });

  it("closeSession persists the updated layouts without the removed session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().closeSession("ws-1", useWorkspaces.getState().layouts["ws-1"].sessions[0].sessionId);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].sessions).toHaveLength(0);
  });

  it("renameSession persists the updated layouts with the new name", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = useWorkspaces.getState().layouts["ws-1"].sessions[0].sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().renameSession("ws-1", sid, "my tab");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].sessions[0].name).toBe("my tab");
  });
});

describe("persist side effects — setDirection / reorderSessions / remove", () => {
  function openedWithSessions() {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().renameSession("ws-1", useWorkspaces.getState().layouts["ws-1"].sessions[0].sessionId, "first");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().renameSession("ws-1", useWorkspaces.getState().layouts["ws-1"].sessions[1].sessionId, "second");
    return useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
  }

  it("setDirection persists the new direction", () => {
    openedWithSessions();
    mockSet.mockClear();

    useWorkspaces.getState().setDirection("ws-1", "vertical");

    expect(lastSavedSessions()["ws-1"].direction).toBe("vertical");
  });

  it("reorderSessions persists the new session order", () => {
    const [first, second] = openedWithSessions();
    mockSet.mockClear();

    useWorkspaces.getState().reorderSessions("ws-1", first, second);

    const saved = lastSavedSessions()["ws-1"].sessions;
    expect(saved[0].name).toBe("second");
    expect(saved[1].name).toBe("first");
  });

  it("remove on a never-opened workspace prunes it from saved-sessions while writing the survivor verbatim", async () => {
    const w2Blueprint = { sessions: [{ kind: "agent", name: "keep" }], direction: "vertical", activeIndex: 0 };
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "w2", name: "W2", folder: "/w2", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      "saved-sessions": {
        w1: { sessions: [{ kind: "agent" }], direction: "horizontal", activeIndex: 0 },
        w2: w2Blueprint,
      },
    });
    await useWorkspaces.getState().load();
    // Neither workspace was opened: both live only in `restorable`.
    expect(useWorkspaces.getState().layouts.w1.sessions).toEqual([]);
    expect(useWorkspaces.getState().restorable.w2).toEqual(w2Blueprint);
    mockSet.mockClear();
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("w1");

    const saved = lastSavedSessions();
    expect(saved).not.toHaveProperty("w1");
    expect(saved.w2).toEqual(w2Blueprint);
  });

  it("remove drops the removed workspace from saved-sessions", async () => {
    const w1 = makeWs({ id: "w1" });
    const w2 = makeWs({ id: "w2" });
    useWorkspaces.setState({ workspaces: [w1, w2] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("w1");
    useWorkspaces.getState().addSession("w1");
    useWorkspaces.getState().open("w2");
    useWorkspaces.getState().addSession("w2");
    mockSet.mockClear();
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("w1");

    const saved = lastSavedSessions();
    expect(saved).not.toHaveProperty("w1");
    expect(saved).toHaveProperty("w2");
  });

  it("focusSession persists the active pane after the debounce window, not synchronously", () => {
    vi.useFakeTimers();
    const [first] = openedWithSessions();
    mockSet.mockClear();

    useWorkspaces.getState().focusSession("ws-1", first);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

    vi.advanceTimersByTime(900);
    expect(lastSavedSessions()["ws-1"].activeIndex).toBe(0);
    vi.useRealTimers();
  });

  it("rapid focusSession calls coalesce into a single debounced write", () => {
    vi.useFakeTimers();
    const [first, second] = openedWithSessions();
    mockSet.mockClear();

    useWorkspaces.getState().focusSession("ws-1", first);
    useWorkspaces.getState().focusSession("ws-1", second);
    useWorkspaces.getState().focusSession("ws-1", first);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

    vi.advanceTimersByTime(900);
    const writes = mockSet.mock.calls.filter(([k]) => k === "saved-sessions");
    expect(writes).toHaveLength(1);
    expect(lastSavedSessions()["ws-1"].activeIndex).toBe(0);
    vi.useRealTimers();
  });
});

describe("useWorkspaces.reorderSessions", () => {
  function openedWithTwo() {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    return useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
  }

  it("moves the active session to the over position", () => {
    const [first, second] = openedWithTwo();
    useWorkspaces.getState().reorderSessions("ws-1", first, second);
    const sessions = useWorkspaces.getState().layouts["ws-1"].sessions;
    expect(sessions[0].sessionId).toBe(second);
    expect(sessions[1].sessionId).toBe(first);
  });

  it("no-ops when activeId equals overId", () => {
    const [first] = openedWithTwo();
    const before = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    useWorkspaces.getState().reorderSessions("ws-1", first, first);
    const after = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops when activeId is not found", () => {
    openedWithTwo();
    const [, second] = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    const before = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    useWorkspaces.getState().reorderSessions("ws-1", "unknown-id", second);
    const after = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops when overId is not found", () => {
    openedWithTwo();
    const [first] = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    const before = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    useWorkspaces.getState().reorderSessions("ws-1", first, "unknown-id");
    const after = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops for unknown workspaceId", () => {
    openedWithTwo();
    const before = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    useWorkspaces.getState().reorderSessions("ghost", before[0], before[1]);
    const after = useWorkspaces.getState().layouts["ws-1"].sessions.map((s) => s.sessionId);
    expect(after).toEqual(before);
  });
});

describe("useActiveWorkspace", () => {
  it("returns undefined when no workspace is active", () => {
    const { result } = renderHook(() => useActiveWorkspace());
    expect(result.current).toBeUndefined();
  });

  it("returns the active workspace when one is open", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);
    const { result } = renderHook(() => useActiveWorkspace());
    expect(result.current?.id).toBe("ws-1");
  });

  it("returns undefined when activeId does not match any workspace", () => {
    useWorkspaces.setState({
      workspaces: [makeWs({ id: "ws-1" })],
      activeId: "ghost",
    } as Parameters<typeof useWorkspaces.setState>[0]);
    const { result } = renderHook(() => useActiveWorkspace());
    expect(result.current).toBeUndefined();
  });
});

describe("useActiveLayout", () => {
  it("returns undefined when no workspace is active", () => {
    const { result } = renderHook(() => useActiveLayout());
    expect(result.current).toBeUndefined();
  });

  it("returns undefined when activeId is set but no layout exists", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);
    const { result } = renderHook(() => useActiveLayout());
    expect(result.current).toBeUndefined();
  });

  it("returns the layout for the active workspace", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    const { result } = renderHook(() => useActiveLayout());
    expect(result.current).toBeDefined();
    expect(result.current?.sessions).toHaveLength(0);
  });
});

describe("useWorkspaces pane sizes", () => {
  function seedLayout(count: number, sizes?: number[]) {
    const wsId = "ws-sizes";
    const sessions = Array.from({ length: count }, (_, i) => ({
      sessionId: `s${i}`,
      kind: "agent" as const,
      status: "working" as const,
      epoch: 0,
    }));
    useWorkspaces.setState({
      workspaces: [makeWs({ id: wsId, sessionCount: count })],
      activeId: wsId,
      layouts: {
        [wsId]: {
          sessions,
          direction: "horizontal" as const,
          activeSessionId: sessions[0]?.sessionId ?? "",
          sizes,
        },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    return wsId;
  }

  const sizesOf = (wsId: string) => useWorkspaces.getState().layouts[wsId].sizes!;
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

  it("addSession appends an equal share and keeps the sum at 1", () => {
    const wsId = seedLayout(2, [0.5, 0.5]);
    useWorkspaces.getState().addSession(wsId);
    const sizes = sizesOf(wsId);
    expect(sizes).toHaveLength(3);
    expect(sum(sizes)).toBeCloseTo(1);
    sizes.forEach((s) => expect(s).toBeCloseTo(1 / 3));
  });

  it("addSession preserves existing proportions", () => {
    const wsId = seedLayout(2, [0.8, 0.2]);
    useWorkspaces.getState().addSession(wsId);
    const sizes = sizesOf(wsId);
    expect(sizes[0] / sizes[1]).toBeCloseTo(4);
    expect(sum(sizes)).toBeCloseTo(1);
  });

  it("closeSession removes the pane's size and renormalizes the rest", () => {
    const wsId = seedLayout(3, [0.5, 0.3, 0.2]);
    useWorkspaces.getState().closeSession(wsId, "s1");
    const sizes = sizesOf(wsId);
    expect(sizes).toHaveLength(2);
    expect(sum(sizes)).toBeCloseTo(1);
    expect(sizes[0] / sizes[1]).toBeCloseTo(2.5); // 0.5 : 0.2
  });

  it("reorderSessions moves each size with its pane", () => {
    const wsId = seedLayout(3, [0.5, 0.3, 0.2]);
    useWorkspaces.getState().reorderSessions(wsId, "s0", "s2");
    const layout = useWorkspaces.getState().layouts[wsId];
    expect(layout.sessions.map((s) => s.sessionId)).toEqual(["s1", "s2", "s0"]);
    expect(layout.sizes).toEqual([0.3, 0.2, 0.5]);
  });

  it("resizePane shifts space between adjacent panes, summing to 1", () => {
    const wsId = seedLayout(2, [0.5, 0.5]);
    useWorkspaces.getState().resizePane(wsId, 0, 100, 1000); // +0.1 fraction
    const sizes = sizesOf(wsId);
    expect(sizes[0]).toBeCloseTo(0.6);
    expect(sizes[1]).toBeCloseTo(0.4);
    expect(sum(sizes)).toBeCloseTo(1);
  });

  it("resizePane enforces a minimum pane size", () => {
    const wsId = seedLayout(2, [0.5, 0.5]);
    useWorkspaces.getState().resizePane(wsId, 0, 100_000, 1000); // huge drag
    const sizes = sizesOf(wsId);
    expect(sizes[1]).toBeCloseTo(0.12); // 120px / 1000px floor
    expect(sizes[0]).toBeCloseTo(0.88);
  });

  it("treats a layout with no prior sizes as equal", () => {
    const wsId = seedLayout(2, undefined);
    useWorkspaces.getState().resizePane(wsId, 0, 100, 1000);
    const sizes = sizesOf(wsId);
    expect(sum(sizes)).toBeCloseTo(1);
    expect(sizes[0]).toBeCloseTo(0.6);
  });
});
