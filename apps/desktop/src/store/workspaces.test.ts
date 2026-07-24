import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { collectLeaves, findLeaf, makeLeaf } from "@/lib/paneTree";
import { ptyIdFor, type PaneNode, type LeafNode, type SplitNode, type Session } from "@/lib/workspaceTypes";

const { mockGet, mockSet, mockSave, mockInvoke } = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockSet: vi.fn(),
  mockSave: vi.fn(),
  // Real `invoke` always returns a Promise; default to a resolved one so
  // fire-and-forget call sites (e.g. clearScrollback's `.catch()`) don't need
  // every test that reaches them to stub a resolved value individually.
  mockInvoke: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = mockGet;
    set = mockSet;
    save = mockSave;
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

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
}));

const mockMachineState = vi.hoisted(() => ({ machineId: null as string | null }));
vi.mock("./machine", () => ({
  useMachine: { getState: () => mockMachineState },
}));

const { mockToast } = vi.hoisted(() => ({
  mockToast: Object.assign(vi.fn().mockReturnValue("toast-id-1"), {
    dismiss: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast: mockToast }));

const { useWorkspaces, useActiveWorkspace, useActiveLayout, useBlockedSessionCount, useLastFocusedTerminalPane } =
  await import("./workspaces");

const layoutOf = (wsId: string) => useWorkspaces.getState().layouts[wsId];
const leavesOf = (wsId: string) => collectLeaves(layoutOf(wsId).root);
const sessionStatusOf = (wsId: string, sid: string) =>
  findLeaf(layoutOf(wsId).root, sid)?.session.status;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function reset() {
  useWorkspaces.setState({
    workspaces: [],
    history: [],
    activeId: undefined,
    layouts: {},
    restorable: {},
    lastFocusedTerminalPane: {},
    loaded: false,
    pendingSync: [],
    previewDetections: {},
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
    type: "workbench" as const,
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
  mockMachineState.machineId = null;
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

  it("loads pre-multi-root cached workspaces (no `folders` key) without error", async () => {
    const legacy = makeWs();
    delete (legacy as { folders?: string[] }).folders;
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([legacy]);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().loaded).toBe(true);
    expect(useWorkspaces.getState().workspaces[0].folders).toBeUndefined();
  });

  it("preserves a cached workspace's `folders` through the backend-unreachable fallback", async () => {
    const cached = [makeWs({ folders: ["/repo/frontend", "/repo/backend"] })];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().workspaces[0].folders).toEqual(["/repo/frontend", "/repo/backend"]);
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

  it("maps homeMachineId from the backend row", async () => {
    const id = crypto.randomUUID();
    const cached = [makeWs({ id })];
    const bw = { ...makeBackendWs(id), homeMachineId: "machine-1" };
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([bw]);

    await useWorkspaces.getState().load();

    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id);
    expect(ws?.homeMachineId).toBe("machine-1");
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

  it("restores the previously active workspace when the backend is reachable", async () => {
    const id = crypto.randomUUID();
    const ws = makeWs({ id });
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([ws]);
      if (key === "active-workspace") return Promise.resolve(id);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([makeBackendWs(id)]);

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().activeId).toBe(id);
  });

  it("restores the previously active workspace when the backend is unreachable", async () => {
    const id = crypto.randomUUID();
    const ws = makeWs({ id });
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([ws]);
      if (key === "active-workspace") return Promise.resolve(id);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockRejectedValue(new Error("ECONNREFUSED"));

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().activeId).toBe(id);
  });

  it("does not restore an active workspace id that no longer exists", async () => {
    const id = crypto.randomUUID();
    const ws = makeWs({ id });
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([ws]);
      if (key === "active-workspace") return Promise.resolve("ws-deleted");
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([makeBackendWs(id)]);

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("stays deactivated when no workspace was previously active", async () => {
    const cached = [makeWs()];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });
    mockClient.getWorkspaces.mockResolvedValue([]);

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().activeId).toBeUndefined();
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
      "saved-sessions": { w1: { root: { type: "leaf", kind: "agent", name: "build" }, activeIndex: 0 } },
    });
    await useWorkspaces.getState().load();
    const s = useWorkspaces.getState();
    expect(s.restorable.w1).toEqual({ root: { type: "leaf", kind: "agent", name: "build" }, activeIndex: 0 });
    expect(s.layouts.w1.root).toBeNull();
    expect(s.layouts.w1.activeSessionId).toBe("");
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

  it("backfills type:'workbench' on legacy history snapshots missing a type", async () => {
    seedStore({
      "workspace-history": [
        { id: "h1", name: "H1", folder: "/h1", agentId: "claude", lastOpenedAt: 1 },
        { id: "h2", name: "H2", folder: "/h2", agentId: "claude", lastOpenedAt: 2 },
      ],
    });
    await useWorkspaces.getState().load();
    const history = useWorkspaces.getState().history;
    expect(history).toHaveLength(2);
    expect(history.every((h) => h.type === "workbench")).toBe(true);
  });

  it("load() migrates a legacy flat saved-sessions blueprint into a tree blueprint", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": { w1: { sessions: [{ kind: "agent", name: "build" }], direction: "vertical", activeIndex: 0 } },
    });
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().restorable.w1).toEqual({
      root: { type: "leaf", kind: "agent", name: "build" },
      activeIndex: 0,
    });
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

  it("homes a local workspace on this machine when paired", async () => {
    mockMachineState.machineId = "this-machine";
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude" });
    expect(useWorkspaces.getState().workspaces[0].homeMachineId).toBe("this-machine");
    expect(mockClient.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ homeMachineId: "this-machine" }),
    );
  });

  it("leaves homeMachineId null for a local workspace when unpaired", async () => {
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude" });
    expect(useWorkspaces.getState().workspaces[0].homeMachineId).toBeNull();
  });

  it("leaves homeMachineId null for an SSH (remoteHost) workspace even when paired", async () => {
    mockMachineState.machineId = "this-machine";
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude", remoteHost: "myserver" });
    expect(useWorkspaces.getState().workspaces[0].homeMachineId).toBeNull();
    expect(mockClient.createWorkspace).toHaveBeenCalledWith(
      expect.objectContaining({ homeMachineId: null }),
    );
  });

  it("stores `folders` locally without sending it to the backend", async () => {
    mockClient.createWorkspace.mockResolvedValue({});
    const id = await useWorkspaces.getState().create({
      name: "W",
      folder: "/repo/frontend",
      folders: ["/repo/backend", "/repo/shared"],
      agentId: "claude",
    });
    expect(useWorkspaces.getState().workspaces[0].folders).toEqual(["/repo/backend", "/repo/shared"]);
    expect(mockClient.createWorkspace).toHaveBeenCalledWith(
      expect.not.objectContaining({ folders: expect.anything() }),
    );
    expect(mockSet).toHaveBeenCalledWith(
      "workspaces",
      expect.arrayContaining([expect.objectContaining({ id, folders: ["/repo/backend", "/repo/shared"] })]),
    );
  });

  it("leaves folders undefined when not provided", async () => {
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude" });
    expect(useWorkspaces.getState().workspaces[0].folders).toBeUndefined();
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

// --- updateConfig() ---

describe("useWorkspaces.updateConfig", () => {
  it("updates env locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateConfig("ws-1", { env: { KEY: "value" } });

    expect(useWorkspaces.getState().workspaces[0].env).toEqual({ KEY: "value" });
    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });

  it("clears env when an empty object is passed", async () => {
    const ws = makeWs({ id: "ws-1", env: { A: "1" } });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateConfig("ws-1", { env: {} });
    expect(useWorkspaces.getState().workspaces[0].env).toBeUndefined();
  });

  it("sets setup and run commands", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateConfig("ws-1", { setup: "npm install", run: "npm run dev" });

    const updated = useWorkspaces.getState().workspaces[0];
    expect(updated.setup).toBe("npm install");
    expect(updated.run).toBe("npm run dev");
  });

  it("clears setup and run when omitted", async () => {
    const ws = makeWs({ id: "ws-1", setup: "npm install", run: "npm run dev" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateConfig("ws-1", {});

    const updated = useWorkspaces.getState().workspaces[0];
    expect(updated.setup).toBeUndefined();
    expect(updated.run).toBeUndefined();
  });

  it("marks the workspace as migrated", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateConfig("ws-1", {});
    expect(useWorkspaces.getState().workspaces[0].configMigrated).toBe(true);
  });
});

// --- togglePin() ---

describe("useWorkspaces.togglePin", () => {
  it("pins an unpinned workspace locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().togglePin("ws-1");

    expect(useWorkspaces.getState().workspaces[0].pinned).toBe(true);
    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });

  it("unpins a pinned workspace", async () => {
    const ws = makeWs({ id: "ws-1", pinned: true });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().togglePin("ws-1");

    expect(useWorkspaces.getState().workspaces[0].pinned).toBe(false);
  });

  it("persists the updated workspaces to the local cache", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().togglePin("ws-1");

    expect(mockSet).toHaveBeenCalledWith("workspaces", [{ ...ws, pinned: true }]);
  });

  it("leaves other workspaces untouched", async () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({ workspaces: [ws1, ws2] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().togglePin("ws-1");

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-2")?.pinned).toBeUndefined();
  });
});

// --- removeHistoryEntry() / clearHistory() ---

function makeSnap(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    type: "workbench" as const,
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude" as const,
    lastOpenedAt: Date.now(),
    ...overrides,
  };
}

describe("useWorkspaces.removeHistoryEntry", () => {
  it("removes only the matching entry from history", async () => {
    const snap1 = makeSnap({ id: "snap-1" });
    const snap2 = makeSnap({ id: "snap-2" });
    useWorkspaces.setState({ history: [snap1, snap2] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().removeHistoryEntry("snap-1");

    expect(useWorkspaces.getState().history).toEqual([snap2]);
  });

  it("persists the updated history", async () => {
    const snap1 = makeSnap({ id: "snap-1" });
    useWorkspaces.setState({ history: [snap1] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().removeHistoryEntry("snap-1");

    expect(mockSet).toHaveBeenCalledWith("workspace-history", []);
  });

  it("is a no-op when the id isn't present", async () => {
    const snap1 = makeSnap({ id: "snap-1" });
    useWorkspaces.setState({ history: [snap1] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().removeHistoryEntry("missing");

    expect(useWorkspaces.getState().history).toEqual([snap1]);
  });
});

describe("useWorkspaces.clearHistory", () => {
  it("empties the history", async () => {
    useWorkspaces.setState({ history: [makeSnap(), makeSnap()] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().clearHistory();

    expect(useWorkspaces.getState().history).toEqual([]);
  });

  it("persists the empty history", async () => {
    useWorkspaces.setState({ history: [makeSnap()] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().clearHistory();

    expect(mockSet).toHaveBeenCalledWith("workspace-history", []);
  });
});

// --- toggleMute() ---

describe("useWorkspaces.toggleMute", () => {
  it("mutes an unmuted workspace locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(useWorkspaces.getState().workspaces[0].muted).toBe(true);
    expect(mockClient.updateWorkspace).not.toHaveBeenCalled();
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
  });

  it("unmutes a muted workspace", async () => {
    const ws = makeWs({ id: "ws-1", muted: true });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(useWorkspaces.getState().workspaces[0].muted).toBe(false);
  });

  it("persists the updated workspaces to the local cache", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(mockSet).toHaveBeenCalledWith("workspaces", [{ ...ws, muted: true }]);
  });

  it("leaves other workspaces untouched", async () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({ workspaces: [ws1, ws2] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().toggleMute("ws-1");

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-2")?.muted).toBeUndefined();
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

  it("clears the persisted active workspace when the active workspace is removed", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("ws-1");
    expect(mockSet).toHaveBeenCalledWith("active-workspace", null);
  });

  it("does not touch the persisted active workspace when removing a non-active workspace", async () => {
    const active = makeWs({ id: "ws-1" });
    const removed = makeWs({ id: "ws-2" });
    useWorkspaces.setState({
      workspaces: [active, removed],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("ws-2");
    expect(mockSet).not.toHaveBeenCalledWith("active-workspace", expect.anything());
  });

  it("queues delete in pendingSync when backend is unreachable", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockRejectedValue(new Error("offline"));

    await useWorkspaces.getState().remove("ws-1");
    expect(useWorkspaces.getState().pendingSync).toContain("ws-1");
  });

  it("clears scrollback for every pane in the removed workspace's layout", async () => {
    const ws = makeWs({ id: "ws-1" });
    const leafA = makeLeaf({ sessionId: "s-a", kind: "agent", status: "idle", scrollbackId: "sb-a" } as Session);
    const leafB = makeLeaf({ sessionId: "s-b", kind: "agent", status: "idle", scrollbackId: "sb-b" } as Session);
    useWorkspaces.setState({
      workspaces: [ws],
      layouts: { "ws-1": { root: { id: "split", type: "split", direction: "horizontal", children: [leafA, leafB], sizes: [0.5, 0.5] } as PaneNode, activeSessionId: "s-a" } },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    mockClient.deleteWorkspace.mockResolvedValue(undefined);
    mockInvoke.mockClear();

    await useWorkspaces.getState().remove("ws-1");

    expect(mockInvoke).toHaveBeenCalledWith("scrollback_clear", { id: "sb-a" });
    expect(mockInvoke).toHaveBeenCalledWith("scrollback_clear", { id: "sb-b" });
  });
});

// --- open() rehydrate ---

describe("useWorkspaces.open rehydrate", () => {
  it("open() rehydrates the workspace's blueprint once and consumes it", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": {
        w1: {
          root: {
            type: "split", direction: "vertical", sizes: [0.5, 0.5],
            children: [
              { type: "leaf", kind: "agent", name: "build" },
              { type: "leaf", kind: "terminal" },
            ],
          },
          activeIndex: 1,
        },
      },
    });
    await useWorkspaces.getState().load();
    useWorkspaces.getState().open("w1");
    const s = useWorkspaces.getState();
    const leaves = collectLeaves(s.layouts.w1.root);
    expect(leaves).toHaveLength(2);
    expect(leaves[0].session.status).toBe("working");
    expect(leaves[0].session.name).toBe("build");
    expect(s.layouts.w1.activeSessionId).toBe(leaves[1].session.sessionId);
    expect(s.restorable.w1).toBeUndefined();
    expect(s.workspaces.find((w) => w.id === "w1")!.sessionCount).toBe(2);
  });

  it("a second open() in the same session does not duplicate panes or re-rehydrate", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": {
        w1: {
          root: {
            type: "split", direction: "horizontal", sizes: [0.5, 0.5],
            children: [
              { type: "leaf", kind: "agent" },
              { type: "leaf", kind: "terminal" },
            ],
          },
          activeIndex: 0,
        },
      },
    });
    await useWorkspaces.getState().load();

    useWorkspaces.getState().open("w1");
    const afterFirst = useWorkspaces.getState();
    expect(afterFirst.restorable.w1).toBeUndefined();
    const idsAfterFirst = collectLeaves(afterFirst.layouts.w1.root).map((l) => l.session.sessionId);

    useWorkspaces.getState().open("w1");
    const afterSecond = useWorkspaces.getState();
    const idsAfterSecond = collectLeaves(afterSecond.layouts.w1.root).map((l) => l.session.sessionId);

    expect(idsAfterSecond).toEqual(idsAfterFirst);
    expect(afterSecond.restorable.w1).toBeUndefined();
  });

  it("persistSessions keeps an un-opened workspace's blueprint intact", async () => {
    const w2Blueprint = { root: { type: "leaf", kind: "agent", name: "keep" }, activeIndex: 0 };
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "w2", name: "W2", folder: "/w2", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      "saved-sessions": {
        w1: { root: { type: "leaf", kind: "agent" }, activeIndex: 0 },
        w2: w2Blueprint,
      },
    });
    await useWorkspaces.getState().load();
    useWorkspaces.getState().open("w1");
    const written = lastSavedSessions();
    expect(written.w2).toEqual(w2Blueprint);
  });
});

// --- open() basics ---

describe("useWorkspaces.open", () => {
  it("sets activeId and creates an empty layout with no session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    expect(useWorkspaces.getState().activeId).toBe("ws-1");
    expect(useWorkspaces.getState().layouts["ws-1"]).toBeDefined();
    expect(useWorkspaces.getState().layouts["ws-1"].root).toBeNull();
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
    const countAfterFirst = leavesOf("ws-1").length;

    useWorkspaces.getState().open("ws-1");
    const countAfterSecond = leavesOf("ws-1").length;

    expect(countAfterSecond).toBe(countAfterFirst);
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

  it("persists the opened workspace id as the active workspace", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    expect(mockSet).toHaveBeenCalledWith("active-workspace", "ws-1");
  });
});

describe("useWorkspaces.deactivate", () => {
  it("clears activeId", () => {
    useWorkspaces.setState({ activeId: "ws-1" } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().deactivate();
    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("persists the active workspace as cleared", () => {
    useWorkspaces.setState({ activeId: "ws-1" } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().deactivate();
    expect(mockSet).toHaveBeenCalledWith("active-workspace", null);
  });
});

// --- tree layout actions ---

describe("tree layout actions", () => {
  beforeEach(() => reset());

  function seedActiveWorkspace() {
    const ws = makeWs();
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: ws.id,
      layouts: { [ws.id]: { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    return ws.id;
  }

  it("addSession seeds the first leaf, then splits the active leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)).toHaveLength(1);
    expect(layoutOf(id).root?.type).toBe("leaf");

    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)).toHaveLength(2);
    expect(layoutOf(id).root?.type).toBe("split");
    // new session is focused
    const leaves = leavesOf(id);
    expect(layoutOf(id).activeSessionId).toBe(leaves[1].session.sessionId);
  });

  it("addTerminalSession seeds a terminal-kind leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    expect(leavesOf(id)[0].session.kind).toBe("terminal");
  });

  it("addWatchSession seeds a watch-kind leaf carrying the watchSessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addWatchSession(id, "remote-sess-1");
    expect(leavesOf(id)[0].session.kind).toBe("watch");
    expect(leavesOf(id)[0].session.watchSessionId).toBe("remote-sess-1");
    expect(leavesOf(id)[0].session.launchOptions).toBeUndefined();
  });

  it("addSession assigns a claudeSessionId to a new agent-kind leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const leaf = leavesOf(id)[0];
    expect(leaf.session.claudeSessionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(leaf.session.claudeSessionStarted).toBeUndefined();
  });

  it("addSession assigns a scrollbackId to every new leaf regardless of kind", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)[0].session.scrollbackId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
  });

  it("addTerminalSession does not assign a claudeSessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    expect(leavesOf(id)[0].session.claudeSessionId).toBeUndefined();
  });

  describe("scratch memory pointer", () => {
    const scratchMemoryPointer =
      "Check ./.atelier/scratch-memory.md for durable notes from past sessions before starting, if it exists.";

    it("stamps a fresh agent session's initialPrompt with the pointer when there is no other instruction", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      expect(leavesOf(id)[0].session.initialPrompt).toBe(scratchMemoryPointer);
    });

    it("does not stamp non-agent sessions with the pointer", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addTerminalSession(id);
      expect(leavesOf(id)[0].session.initialPrompt).toBeUndefined();
    });

    it("does not re-stamp an existing session on resume (resetSession leaves initialPrompt untouched)", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const sessionId = leavesOf(id)[0].session.sessionId;
      const promptAfterCreate = leavesOf(id)[0].session.initialPrompt;

      useWorkspaces.getState().resetSession(id, sessionId);

      const promptAfterReset = leavesOf(id).find((l) => l.session.sessionId === sessionId)?.session.initialPrompt;
      expect(promptAfterReset).toBe(promptAfterCreate);
    });
  });

  it("markClaudeSessionStarted flips claudeSessionStarted to true", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markClaudeSessionStarted(id, sid);
    expect(leavesOf(id)[0].session.claudeSessionStarted).toBe(true);
  });

  it("markClaudeSessionStarted is idempotent — a second call does not re-persist", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markClaudeSessionStarted(id, sid);

    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markClaudeSessionStarted(id, sid);
    const after = leavesOf(id)[0].session;

    expect(after).toBe(before); // same object reference: no state churn on the second call
  });

  it("markClaudeSessionStarted is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markClaudeSessionStarted(id, "nonexistent-session");
    expect(leavesOf(id)[0].session).toEqual(before);
  });

  it("markAgentSessionStarted flips agentSessionStarted to true", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);
    expect(leavesOf(id)[0].session.agentSessionStarted).toBe(true);
  });

  it("markAgentSessionStarted is idempotent — a second call does not re-persist", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);

    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);
    const after = leavesOf(id)[0].session;

    expect(after).toBe(before);
  });

  it("markAgentSessionStarted is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markAgentSessionStarted(id, "nonexistent-session");
    expect(leavesOf(id)[0].session).toEqual(before);
  });

  it("markSessionAccount stamps the session's accountId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markSessionAccount(id, sid, "acc-1");
    expect(leavesOf(id)[0].session.accountId).toBe("acc-1");
  });

  it("markSessionAccount is idempotent — setting the same accountId again does not re-persist", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markSessionAccount(id, sid, "acc-1");

    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markSessionAccount(id, sid, "acc-1");
    const after = leavesOf(id)[0].session;

    expect(after).toBe(before); // same object reference: no state churn on the second call
  });

  it("markSessionAccount is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const before = leavesOf(id)[0].session;
    useWorkspaces.getState().markSessionAccount(id, "nonexistent-session", "acc-1");
    expect(leavesOf(id)[0].session).toEqual(before);
  });

  it("splitPane splits a specific pane in the requested direction and kind", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const first = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().splitPane(id, first, "horizontal", "terminal");
    expect(layoutOf(id).root?.type).toBe("split");
    const leaves = leavesOf(id);
    expect(leaves).toHaveLength(2);
    expect(leaves.some((l) => l.session.kind === "terminal")).toBe(true);
  });

  it("runScript creates a script-kind leaf carrying the invocation", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    const leaf = leavesOf(id)[0];
    expect(leaf.session.kind).toBe("script");
    expect(leaf.session.name).toBe("dev");
    expect(leaf.session.scriptCommand).toBe("pnpm");
    expect(leaf.session.scriptArgs).toEqual(["run", "dev"]);
    expect(leaf.session.scriptCwd).toBe("/repo");
  });

  it("runScript splits the whole root, not the focused leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    expect(layoutOf(id).root?.type).toBe("split");
    const leaves = leavesOf(id);
    expect(leaves).toHaveLength(2);
    expect(leaves.some((l) => l.session.kind === "agent")).toBe(true);
    expect(leaves.some((l) => l.session.kind === "script")).toBe(true);
    // the new script pane is focused
    expect(layoutOf(id).activeSessionId).toBe(leaves.find((l) => l.session.kind === "script")?.session.sessionId);
  });

  it("runScript focuses an existing non-exited pane with the same name instead of duplicating", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    useWorkspaces.getState().addSession(id); // steal focus onto a different pane
    const scriptSessionId = leavesOf(id).find((l) => l.session.kind === "script")!.session.sessionId;

    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });

    expect(leavesOf(id)).toHaveLength(2); // no new pane created
    expect(layoutOf(id).activeSessionId).toBe(scriptSessionId);
  });

  it("runScript creates a new pane if the prior same-named pane has exited", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    const firstId = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, firstId, "exited");

    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });

    expect(leavesOf(id)).toHaveLength(2);
    expect(sessionStatusOf(id, firstId)).toBe("exited");
  });

  it("runScript is a no-op for a workspace absent from layouts", () => {
    seedActiveWorkspace();
    const layoutsBefore = useWorkspaces.getState().layouts;
    const workspacesBefore = useWorkspaces.getState().workspaces;

    expect(() =>
      useWorkspaces
        .getState()
        .runScript("nonexistent-workspace-id", { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" }),
    ).not.toThrow();

    expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
    expect(useWorkspaces.getState().workspaces).toBe(workspacesBefore);
  });

  it("runScript schedules persistence when focusing an existing same-named pane", () => {
    vi.useFakeTimers();
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    useWorkspaces.getState().addSession(id); // steal focus onto a different pane
    mockSet.mockClear();

    useWorkspaces.getState().runScript(id, { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    vi.useRealTimers();
  });

  it("addLogSession creates a log-kind leaf carrying the invocation", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addLogSession(id, { name: "tail", command: "pwsh.exe", args: ["-Command", "tail -f build.log"], cwd: "/repo" });
    const leaf = leavesOf(id)[0];
    expect(leaf.session.kind).toBe("log");
    expect(leaf.session.name).toBe("tail");
    expect(leaf.session.logCommand).toBe("pwsh.exe");
    expect(leaf.session.logArgs).toEqual(["-Command", "tail -f build.log"]);
    expect(leaf.session.logCwd).toBe("/repo");
  });

  it("addLogSession splits the whole root, not the focused leaf, and focuses the new pane", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
    useWorkspaces.getState().addLogSession(id, { name: "tail", command: "pwsh.exe", args: [], cwd: "/repo" });
    expect(layoutOf(id).root?.type).toBe("split");
    const leaves = leavesOf(id);
    expect(leaves).toHaveLength(2);
    expect(layoutOf(id).activeSessionId).toBe(leaves.find((l) => l.session.kind === "log")?.session.sessionId);
  });

  it("addLogSession always creates a new pane, even with a duplicate command", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addLogSession(id, { name: "tail", command: "pwsh.exe", args: [], cwd: "/repo" });
    useWorkspaces.getState().addLogSession(id, { name: "tail", command: "pwsh.exe", args: [], cwd: "/repo" });
    expect(leavesOf(id)).toHaveLength(2);
  });

  it("addLogSession is a no-op for a workspace absent from layouts", () => {
    seedActiveWorkspace();
    const layoutsBefore = useWorkspaces.getState().layouts;
    const workspacesBefore = useWorkspaces.getState().workspaces;

    expect(() =>
      useWorkspaces
        .getState()
        .addLogSession("nonexistent-workspace-id", { name: "tail", command: "pwsh.exe", args: [], cwd: "/repo" }),
    ).not.toThrow();

    expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
    expect(useWorkspaces.getState().workspaces).toBe(workspacesBefore);
  });

  describe("openFile", () => {
    it("creates a file-kind leaf carrying the path and name", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      const leaf = leavesOf(id)[0];
      expect(leaf.session.kind).toBe("file");
      expect(leaf.session.name).toBe("App.tsx");
      expect(leaf.session.filePath).toBe("/repo/src/App.tsx");
      expect(leaf.session.status).toBe("idle");
    });

    it("splits the whole root, not the focused leaf", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      expect(layoutOf(id).root?.type).toBe("split");
      const leaves = leavesOf(id);
      expect(leaves).toHaveLength(2);
      expect(leaves.some((l) => l.session.kind === "agent")).toBe(true);
      expect(leaves.some((l) => l.session.kind === "file")).toBe(true);
      expect(layoutOf(id).activeSessionId).toBe(leaves.find((l) => l.session.kind === "file")?.session.sessionId);
    });

    it("reuses the existing file pane and swaps its path instead of duplicating", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      const fileSessionId = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane

      useWorkspaces.getState().openFile(id, { name: "utils.ts", path: "/repo/src/lib/utils.ts" });

      expect(leavesOf(id)).toHaveLength(2); // no new pane created
      const fileLeaf = leavesOf(id).find((l) => l.session.kind === "file")!;
      expect(fileLeaf.session.sessionId).toBe(fileSessionId);
      expect(fileLeaf.session.name).toBe("utils.ts");
      expect(fileLeaf.session.filePath).toBe("/repo/src/lib/utils.ts");
      expect(layoutOf(id).activeSessionId).toBe(fileSessionId);
    });

    it("is a no-op for a workspace absent from layouts", () => {
      seedActiveWorkspace();
      const layoutsBefore = useWorkspaces.getState().layouts;
      const workspacesBefore = useWorkspaces.getState().workspaces;

      expect(() =>
        useWorkspaces.getState().openFile("nonexistent-workspace-id", { name: "a.ts", path: "/a.ts" }),
      ).not.toThrow();

      expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
      expect(useWorkspaces.getState().workspaces).toBe(workspacesBefore);
    });

    it("schedules persistence when reusing the existing pane", () => {
      vi.useFakeTimers();
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane
      mockSet.mockClear();

      useWorkspaces.getState().openFile(id, { name: "utils.ts", path: "/repo/src/lib/utils.ts" });
      expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

      vi.advanceTimersByTime(900);
      expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
      vi.useRealTimers();
    });
  });

  it("closeSession removes a leaf and reassigns active; last close empties root", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const [a, b] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().closeSession(id, b);
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([a]);
    expect(layoutOf(id).activeSessionId).toBe(a);
    useWorkspaces.getState().closeSession(id, a);
    expect(layoutOf(id).root).toBeNull();
    expect(layoutOf(id).activeSessionId).toBe("");
  });

  it("closeSession clears the closed pane's scrollback file", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const scrollbackId = leavesOf(id)[0].session.scrollbackId;
    mockInvoke.mockClear();

    useWorkspaces.getState().closeSession(id, sid);

    expect(mockInvoke).toHaveBeenCalledWith("scrollback_clear", { id: scrollbackId });
  });

  it("closeSession collapses a nested sub-split and reassigns active at depth > 1", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // a (root = leaf a)
    const a = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().splitPane(id, a, "vertical", "agent"); // root = split(v)[a, b]
    const b = leavesOf(id).map((l) => l.session.sessionId).find((s) => s !== a)!;
    // split a in a different direction → forces a nested sub-split under the root's first child
    useWorkspaces.getState().splitPane(id, a, "horizontal", "agent"); // root = split(v)[ split(h)[a, c], b ]
    const c = layoutOf(id).activeSessionId; // splitPane focuses the new leaf

    // sanity: deep tree, root's first child is an inner split containing a and c
    const before = layoutOf(id).root!;
    if (before.type !== "split") throw new Error("expected split root");
    const inner = before.children[0];
    if (inner.type !== "split") throw new Error("expected nested inner split");
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([a, c, b]);
    expect(c).not.toBe("");
    expect(c).not.toBe(a);

    // close the active leaf inside the inner split → inner split collapses to its lone survivor
    useWorkspaces.getState().closeSession(id, c);

    const root = layoutOf(id).root!;
    if (root.type !== "split") throw new Error("expected split root after collapse");
    // inner sub-split is gone: root is now a flat split([a, b]), not split([split([a]), b])
    expect(root.children.map((ch) => ch.type)).toEqual(["leaf", "leaf"]);
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([a, b]);
    expect(leavesOf(id).map((l) => l.session.sessionId)).not.toContain(c);
    // active was the closed leaf → reassigned to a remaining leaf (the last one)
    expect(layoutOf(id).activeSessionId).toBe(b);
  });

  it("dropSession moves a leaf via dropLeaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // a
    useWorkspaces.getState().addSession(id); // b (split of [a,b])
    const [a, b] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession(id, a, b, "right"); // move a after b
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([b, a]);
  });

  it("focusSession updates activeSessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const first = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().focusSession(id, first);
    expect(layoutOf(id).activeSessionId).toBe(first);
  });

  describe("lastFocusedTerminalPane tracking", () => {
    it("addSession/addTerminalSession seed the tracker for terminal-kind panes", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id); // agent-kind
      const agent = leavesOf(id)[0].session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));

      useWorkspaces.getState().addTerminalSession(id); // terminal-kind
      const terminal = leavesOf(id)[1].session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: terminal }));
    });

    it("addWatchSession seeds the tracker for the new watch-kind pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addWatchSession(id, "remote-sess-1");
      const watch = leavesOf(id)[0].session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: watch }));
    });

    it("focusing a terminal-kind pane updates the tracker", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      useWorkspaces.getState().addTerminalSession(id);
      const [agent] = leavesOf(id).map((l) => l.session.sessionId);

      useWorkspaces.getState().focusSession(id, agent);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("focusing a non-terminal-kind pane (preview) does not update the tracker", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const agent = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      const preview = leavesOf(id).find((l) => l.session.kind === "preview")!.session.sessionId;

      useWorkspaces.getState().focusSession(id, preview);
      expect(layoutOf(id).activeSessionId).toBe(preview);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("focusing an unknown session id in a workspace with no layout is a no-op", () => {
      useWorkspaces.getState().focusSession("ghost-ws", "ghost-session");
      expect(useWorkspaces.getState().lastFocusedTerminalPane["ghost-ws"]).toBeUndefined();
    });

    it("splitPane tracks the newly created terminal-kind pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const first = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().splitPane(id, first, "horizontal", "terminal");
      const split = leavesOf(id).find((l) => l.session.sessionId !== first)!.session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: split }));
    });

    it("splitPane does not track a newly created non-terminal-kind pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const first = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().splitPane(id, first, "horizontal", "file");
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: first }));
    });

    it("runScript tracks both a newly created and a refocused existing script pane", () => {
      const id = seedActiveWorkspace();
      const spec = { name: "build", command: "npm", args: ["run", "build"], cwd: undefined };
      useWorkspaces.getState().runScript(id, spec);
      const script = leavesOf(id).find((l) => l.session.kind === "script")!.session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: script }));

      useWorkspaces.getState().addSession(id); // steal the tracker with an agent pane
      const agent = leavesOf(id).find((l) => l.session.kind === "agent")!.session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));

      useWorkspaces.getState().runScript(id, spec); // re-runs the same script → refocuses existing
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: script }));
    });

    it("addLogSession does not update the tracker (log panes are read-only)", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const agent = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().addLogSession(id, { name: "watch", command: "npm", args: ["run", "watch"], cwd: undefined });
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("closing a non-tracked pane leaves the tracker untouched", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      useWorkspaces.getState().addTerminalSession(id);
      const [agent, terminal] = leavesOf(id).map((l) => l.session.sessionId);
      useWorkspaces.getState().focusSession(id, agent);

      useWorkspaces.getState().closeSession(id, terminal);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("closing the tracked pane falls back to the layout's new active pane when it's terminal-kind", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      useWorkspaces.getState().addTerminalSession(id);
      const [agent, terminal] = leavesOf(id).map((l) => l.session.sessionId);
      useWorkspaces.getState().focusSession(id, terminal);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: terminal }));

      useWorkspaces.getState().closeSession(id, terminal);
      expect(layoutOf(id).activeSessionId).toBe(agent);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("closing the tracked pane falls back to another live terminal-kind pane when the new active pane isn't one", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id); // agent
      const agent = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().addTerminalSession(id); // terminal, becomes active + tracked
      const terminal = leavesOf(id)[1].session.sessionId;
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173"); // preview, becomes active
      const preview = leavesOf(id).find((l) => l.session.kind === "preview")!.session.sessionId;
      expect(layoutOf(id).activeSessionId).toBe(preview);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: terminal }));

      useWorkspaces.getState().closeSession(id, terminal);
      // new active pane (whatever remains) need not be terminal-kind, but the
      // tracker must still fall back to the remaining live terminal-kind pane.
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("closing the tracked pane clears the entry when no terminal-kind pane remains", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addTerminalSession(id);
      const terminal = leavesOf(id)[0].session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: terminal }));

      useWorkspaces.getState().closeSession(id, terminal);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(useWorkspaces.getState().lastFocusedTerminalPane, id)).toBe(false);
    });

    it("closeSession on an unknown workspace/session is a no-op for the tracker", () => {
      expect(() => useWorkspaces.getState().closeSession("ghost-ws", "ghost-session")).not.toThrow();
      expect(useWorkspaces.getState().lastFocusedTerminalPane["ghost-ws"]).toBeUndefined();
    });

    it("removing a workspace clears its tracker entry", async () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addTerminalSession(id);
      const terminal = leavesOf(id)[0].session.sessionId;
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: terminal }));
      mockClient.deleteWorkspace.mockResolvedValue(undefined);

      await useWorkspaces.getState().remove(id);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(useWorkspaces.getState().lastFocusedTerminalPane, id)).toBe(false);
    });

    it("open seeds the tracker from a terminal-kind active session", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addTerminalSession(id);
      const terminal = leavesOf(id)[0].session.sessionId;
      useWorkspaces.setState({ lastFocusedTerminalPane: {} } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();

      useWorkspaces.getState().open(id);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: terminal }));
    });

    it("open does not seed the tracker when the active session is non-terminal-kind (preview)", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      const preview = leavesOf(id).find((l) => l.session.kind === "preview")!.session.sessionId;
      expect(layoutOf(id).activeSessionId).toBe(preview);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();

      useWorkspaces.getState().open(id);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();
    });
  });

  describe("useLastFocusedTerminalPane selector", () => {
    it("returns undefined when nothing has been tracked for the workspace", () => {
      const { result } = renderHook(() => useLastFocusedTerminalPane("ws-none"));
      expect(result.current).toBeUndefined();
    });

    it("returns the tracked session id for the workspace", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const agent = leavesOf(id)[0].session.sessionId;
      const { result } = renderHook(() => useLastFocusedTerminalPane(id));
      expect(result.current).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("does not return a new literal on repeated calls with an unchanged value", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const first = useWorkspaces.getState().lastFocusedTerminalPane[id];
      const second = useWorkspaces.getState().lastFocusedTerminalPane[id];
      expect(first).toBe(second);
    });
  });

  it("applySessionEvent updates a leaf's status in place", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    expect(sessionStatusOf(id, sid)).toBe("exited");
  });

  it("updateLiveCwd sets a leaf's liveCwd field", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().updateLiveCwd(id, sid, "/home/user/other");
    expect(leavesOf(id)[0].session.liveCwd).toBe("/home/user/other");
  });

  it("updateLiveCwd overwrites a prior liveCwd as the shell reports new cds", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().updateLiveCwd(id, sid, "/a");
    useWorkspaces.getState().updateLiveCwd(id, sid, "/b");
    expect(leavesOf(id)[0].session.liveCwd).toBe("/b");
  });

  it("updateLiveCwd is a no-op for an unknown workspace", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().updateLiveCwd("no-such-workspace", sid, "/x");
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  it("markShellReady sets a leaf's shellReady flag", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markShellReady(id, sid);
    expect(leavesOf(id)[0].session.shellReady).toBe(true);
  });

  it("markShellReady stays true once set, on a repeated call", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markShellReady(id, sid);
    useWorkspaces.getState().markShellReady(id, sid);
    expect(leavesOf(id)[0].session.shellReady).toBe(true);
  });

  it("markShellReady is a no-op for an unknown workspace", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().markShellReady("no-such-workspace", sid);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  it("applySessionEvent drives status through the reducer", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const store = useWorkspaces.getState();

    store.applySessionEvent(id, sid, "blocked");
    expect(sessionStatusOf(id, sid)).toBe("blocked");

    store.applySessionEvent(id, sid, "submitted");
    expect(sessionStatusOf(id, sid)).toBe("working");

    store.applySessionEvent(id, sid, "done");
    expect(sessionStatusOf(id, sid)).toBe("done");

    store.applySessionEvent(id, sid, "focused");
    expect(sessionStatusOf(id, sid)).toBe("idle");
  });

  it("applySessionEvent does not change an exited session (except started)", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    useWorkspaces.getState().applySessionEvent(id, sid, "submitted");
    expect(sessionStatusOf(id, sid)).toBe("exited");
  });

  it("applySessionEvent does not persist or change state reference for a true no-op", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().applySessionEvent(id, sid, "submitted");

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });

  it("renameSession sets the session name", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().renameSession(id, sid, "my tab");
    expect(findLeaf(layoutOf(id).root, sid)?.session.name).toBe("my tab");
  });

  it("renameSession is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const rootBefore = layoutOf(id).root;
    useWorkspaces.getState().renameSession(id, "nonexistent-session", "my tab");
    expect(layoutOf(id).root).toBe(rootBefore);
  });

  it("applySessionEvent does not no-op when only unread would change", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "done");
    useWorkspaces.getState().open("ws-bg");
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBeFalsy();
    useWorkspaces.setState({ activeId: "ws-other" } as Parameters<typeof useWorkspaces.setState>[0]);
    const stateBefore = useWorkspaces.getState();

    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "done");

    expect(useWorkspaces.getState()).not.toBe(stateBefore);
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.status).toBe("done");
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBe(true);
  });

  it("applyDerivedTitle sets the session name when unset", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applyDerivedTitle(id, sid, "Fix the login bug");
    expect(findLeaf(layoutOf(id).root, sid)?.session.name).toBe("Fix the login bug");
  });

  it("applyDerivedTitle does not overwrite an existing user-set name", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().renameSession(id, sid, "my tab");
    useWorkspaces.getState().applyDerivedTitle(id, sid, "Fix the login bug");
    expect(findLeaf(layoutOf(id).root, sid)?.session.name).toBe("my tab");
  });

  it("resetSession bumps the session epoch and restores working status", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    useWorkspaces.getState().resetSession(id, sid);
    const session = findLeaf(layoutOf(id).root, sid)?.session;
    expect(session?.epoch).toBe(1);
    expect(session?.status).toBe("working");
  });

  it("resetSession refreshes lastFocusedTerminalPane to the bumped-epoch pty id when this session was tracked", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: sid, epoch: 0 }));

    useWorkspaces.getState().resetSession(id, sid);

    expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: sid, epoch: 1 }));
  });

  it("resetSession does not touch lastFocusedTerminalPane when the reset session wasn't the tracked one", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // tracked
    useWorkspaces.getState().addTerminalSession(id); // becomes tracked instead
    const untracked = leavesOf(id)[0].session.sessionId;
    const tracked = leavesOf(id)[1].session.sessionId;
    expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: tracked }));

    useWorkspaces.getState().resetSession(id, untracked);

    expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: tracked }));
  });

  it("resetSession clears unread", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    useWorkspaces.getState().resetSession(id, sid);
    const session = findLeaf(layoutOf(id).root, sid)?.session;
    expect(session?.unread).toBeFalsy();
  });

  it("resetSession rotates claudeSessionId and clears claudeSessionStarted", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markClaudeSessionStarted(id, sid);
    const before = leavesOf(id)[0].session.claudeSessionId;

    useWorkspaces.getState().resetSession(id, sid);

    const after = leavesOf(id)[0].session;
    expect(after.claudeSessionId).not.toBe(before);
    expect(after.claudeSessionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(after.claudeSessionStarted).toBeUndefined();
  });

  it("resetSession clears agentSessionStarted", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markAgentSessionStarted(id, sid);
    expect(leavesOf(id)[0].session.agentSessionStarted).toBe(true);

    useWorkspaces.getState().resetSession(id, sid);
    expect(leavesOf(id)[0].session.agentSessionStarted).toBeUndefined();
  });

  it("resetSession rotates scrollbackId and clears the old scrollback file", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = leavesOf(id)[0].session.scrollbackId;
    mockInvoke.mockClear();

    useWorkspaces.getState().resetSession(id, sid);

    const after = leavesOf(id)[0].session.scrollbackId;
    expect(after).not.toBe(before);
    expect(after).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(mockInvoke).toHaveBeenCalledWith("scrollback_clear", { id: before });
  });

  it("resetSession leaves claudeSessionId untouched for a terminal-kind session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    expect(leavesOf(id)[0].session.claudeSessionId).toBeUndefined();

    useWorkspaces.getState().resetSession(id, sid);

    expect(leavesOf(id)[0].session.claudeSessionId).toBeUndefined();
  });

  it("flagSession sets the flagged field on the session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().flagSession(id, sid, true);
    expect(findLeaf(layoutOf(id).root, sid)?.session.flagged).toBe(true);
  });

  it("flagSession clears the flagged field when passed false", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().flagSession(id, sid, true);
    useWorkspaces.getState().flagSession(id, sid, false);
    expect(findLeaf(layoutOf(id).root, sid)?.session.flagged).toBeUndefined();
  });

  it("flagSession is a no-op for an unknown workspaceId", () => {
    const id = seedActiveWorkspace();
    const before = layoutOf(id);
    useWorkspaces.getState().flagSession("nonexistent-ws", "any-session", true);
    expect(layoutOf(id)).toBe(before);
  });

  it("flagSession is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const rootBefore = layoutOf(id).root;
    useWorkspaces.getState().flagSession(id, "nonexistent-session", true);
    expect(layoutOf(id).root).toBe(rootBefore);
  });

  it("setHandoffNote sets the handoffNote field on the session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote(id, sid, "check the flaky test before merging");
    expect(findLeaf(layoutOf(id).root, sid)?.session.handoffNote).toBe("check the flaky test before merging");
  });

  it("setHandoffNote clears the handoffNote field when passed an empty string", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote(id, sid, "check the flaky test before merging");
    useWorkspaces.getState().setHandoffNote(id, sid, "");
    expect(findLeaf(layoutOf(id).root, sid)?.session.handoffNote).toBeUndefined();
  });

  it("setHandoffNote trims whitespace-only input to undefined", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote(id, sid, "   ");
    expect(findLeaf(layoutOf(id).root, sid)?.session.handoffNote).toBeUndefined();
  });

  it("setHandoffNote is a no-op for an unknown workspaceId", () => {
    const id = seedActiveWorkspace();
    const before = layoutOf(id);
    useWorkspaces.getState().setHandoffNote("nonexistent-ws", "any-session", "a note");
    expect(layoutOf(id)).toBe(before);
  });

  it("setHandoffNote is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const rootBefore = layoutOf(id).root;
    useWorkspaces.getState().setHandoffNote(id, "nonexistent-session", "a note");
    expect(layoutOf(id).root).toBe(rootBefore);
  });

  it("muteSession sets the muted field on the session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().muteSession(id, sid, true);
    expect(findLeaf(layoutOf(id).root, sid)?.session.muted).toBe(true);
  });

  it("muteSession clears the muted field when passed false", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().muteSession(id, sid, true);
    useWorkspaces.getState().muteSession(id, sid, false);
    expect(findLeaf(layoutOf(id).root, sid)?.session.muted).toBeUndefined();
  });

  it("muteSession is a no-op for an unknown workspaceId", () => {
    const id = seedActiveWorkspace();
    const before = layoutOf(id);
    mockSet.mockClear();
    useWorkspaces.getState().muteSession("nonexistent-ws", "any-session", true);
    expect(layoutOf(id)).toBe(before);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("muteSession is a no-op for an unknown sessionId", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const rootBefore = layoutOf(id).root;
    mockSet.mockClear();
    useWorkspaces.getState().muteSession(id, "nonexistent-session", true);
    expect(layoutOf(id).root).toBe(rootBefore);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("resetSession only touches the target session", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const [sid, otherId] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().resetSession(id, sid);
    expect(findLeaf(layoutOf(id).root, otherId)?.session.epoch).toBeUndefined();
  });

  it("applySessionEvent sets unread=true when session goes done in a non-active workspace", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;

    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "done");

    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBe(true);
  });

  it("applySessionEvent does NOT set unread when session goes done in the active workspace", () => {
    const ws = makeWs({ id: "ws-active" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-active",
      layouts: { "ws-active": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-active");
    const sid = leavesOf("ws-active")[0].session.sessionId;

    useWorkspaces.getState().applySessionEvent("ws-active", sid, "done");

    expect(findLeaf(layoutOf("ws-active").root, sid)?.session.unread).toBeFalsy();
  });

  it("applySessionEvent does NOT set unread for non-done status in a non-active workspace", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;

    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "submitted");

    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBeFalsy();
  });

  it("open clears unread on all sessions in the workspace", () => {
    const ws = makeWs({ id: "ws-unread" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-unread": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-unread");
    useWorkspaces.getState().addSession("ws-unread");
    const [sid1, sid2] = leavesOf("ws-unread").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-unread", sid1, "done");
    useWorkspaces.getState().applySessionEvent("ws-unread", sid2, "done");
    expect(findLeaf(layoutOf("ws-unread").root, sid1)?.session.unread).toBe(true);
    expect(findLeaf(layoutOf("ws-unread").root, sid2)?.session.unread).toBe(true);

    useWorkspaces.getState().open("ws-unread");

    expect(findLeaf(layoutOf("ws-unread").root, sid1)?.session.unread).toBe(false);
    expect(findLeaf(layoutOf("ws-unread").root, sid2)?.session.unread).toBe(false);
  });

  it("resizePane shifts space between adjacent children of a split", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const splitId = layoutOf(id).root!.id;
    useWorkspaces.getState().resizePane(id, splitId, 0, 100, 1000); // +0.1 fraction
    const root = layoutOf(id).root;
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.sizes[0]).toBeCloseTo(0.6);
    expect(root.sizes[1]).toBeCloseTo(0.4);
  });

  describe("openPreviewPane", () => {
    it("creates an idle preview-kind leaf with the given url", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      const leaf = leavesOf(id)[0];
      expect(leaf.session.kind).toBe("preview");
      expect(leaf.session.previewUrl).toBe("http://localhost:5173");
      expect(leaf.session.status).toBe("idle");
    });

    it("creates a blank preview pane when no url is given", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id);
      const leaf = leavesOf(id)[0];
      expect(leaf.session.kind).toBe("preview");
      expect(leaf.session.previewUrl).toBeUndefined();
    });

    it("splits the whole root, not the focused leaf, and focuses the new pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id); // seed an existing agent pane, focused
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      expect(layoutOf(id).root?.type).toBe("split");
      const leaves = leavesOf(id);
      expect(leaves).toHaveLength(2);
      expect(leaves.some((l) => l.session.kind === "agent")).toBe(true);
      const previewLeaf = leaves.find((l) => l.session.kind === "preview")!;
      expect(layoutOf(id).activeSessionId).toBe(previewLeaf.session.sessionId);
    });

    it("reuses the existing preview pane and updates its url instead of duplicating", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane
      const previewSessionId = leavesOf(id).find((l) => l.session.kind === "preview")!.session.sessionId;

      useWorkspaces.getState().openPreviewPane(id, "http://localhost:3000");

      expect(leavesOf(id)).toHaveLength(2); // no new pane created
      const previewLeaf = leavesOf(id).find((l) => l.session.kind === "preview")!;
      expect(previewLeaf.session.sessionId).toBe(previewSessionId);
      expect(previewLeaf.session.previewUrl).toBe("http://localhost:3000");
      expect(layoutOf(id).activeSessionId).toBe(previewSessionId);
    });

    it("focuses the existing preview pane without changing its url when called with no url", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane
      useWorkspaces.setState({ previewDetections: { [id]: "http://localhost:9999" } });

      useWorkspaces.getState().openPreviewPane(id);

      const previewLeaf = leavesOf(id).find((l) => l.session.kind === "preview")!;
      expect(previewLeaf.session.previewUrl).toBe("http://localhost:5173");
      expect(layoutOf(id).activeSessionId).toBe(previewLeaf.session.sessionId);
      expect(useWorkspaces.getState().previewDetections[id]).toBeUndefined();
    });

    it("is a no-op for a workspace absent from layouts", () => {
      seedActiveWorkspace();
      const layoutsBefore = useWorkspaces.getState().layouts;
      const workspacesBefore = useWorkspaces.getState().workspaces;

      expect(() =>
        useWorkspaces.getState().openPreviewPane("nonexistent-workspace-id", "http://localhost:5173"),
      ).not.toThrow();

      expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
      expect(useWorkspaces.getState().workspaces).toBe(workspacesBefore);
    });

    it("schedules persistence when focusing an existing preview pane", () => {
      vi.useFakeTimers();
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      useWorkspaces.getState().addSession(id); // steal focus onto a different pane
      mockSet.mockClear();

      useWorkspaces.getState().openPreviewPane(id, "http://localhost:3000");
      expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

      vi.advanceTimersByTime(900);
      expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
      vi.useRealTimers();
    });

    it("clears the workspace's stale dev-server detection when creating a new preview pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.setState({ previewDetections: { [id]: "http://localhost:9999" } });

      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");

      expect(useWorkspaces.getState().previewDetections[id]).toBeUndefined();
    });

    it("clears the workspace's stale dev-server detection when reusing an existing preview pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      useWorkspaces.setState({ previewDetections: { [id]: "http://localhost:9999" } });

      useWorkspaces.getState().openPreviewPane(id, "http://localhost:3000");

      expect(useWorkspaces.getState().previewDetections[id]).toBeUndefined();
    });
  });
});

// --- persist side effects ---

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
      expect.objectContaining({ root: null, activeIndex: -1 }),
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
    expect(saved["ws-1"].root).toEqual(expect.objectContaining({ type: "leaf", kind: "agent" }));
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
    expect(saved["ws-1"].root).toEqual(expect.objectContaining({ type: "leaf", kind: "terminal" }));
  });

  it("persistSessions drops watch leaves from the saved blueprint", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().addWatchSession("ws-1", "remote-sess-1");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });

  it("persistSessions drops script leaves from the saved blueprint", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().runScript("ws-1", { name: "dev", command: "pnpm", args: ["run", "dev"], cwd: "/repo" });

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });

  it("persistSessions drops preview leaves from the saved blueprint", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().openPreviewPane("ws-1", "http://localhost:5173");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });

  it("persistSessions drops file leaves from the saved blueprint", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().openFile("ws-1", { name: "App.tsx", path: "/repo/src/App.tsx" });

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });

  it("persistSessions keeps log leaves in the saved blueprint, unlike script", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().addLogSession("ws-1", { name: "tail", command: "pwsh.exe", args: ["-Command", "tail -f build.log"], cwd: "/repo" });

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toEqual(expect.objectContaining({ type: "leaf", kind: "log" }));
  });

  it("openFile persists synchronously on the new-pane path with an updated sessionCount cache", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    mockSet.mockClear();

    // first openFile: no existing file leaf → the new-pane branch persists immediately (no debounce)
    useWorkspaces.getState().openFile("ws-1", { name: "App.tsx", path: "/repo/src/App.tsx" });

    const keys = mockSet.mock.calls.map(([k]) => k);
    expect(keys).toContain("saved-sessions");
    expect(keys).toContain("workspaces");

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1")!.sessionCount).toBe(1);
    const savedWorkspaces = setLastCallFor("workspaces");
    expect(savedWorkspaces.find((w: { id: string }) => w.id === "ws-1").sessionCount).toBe(1);
  });

  it("persistSessions reconciles activeSessionId to the surviving pane when the active watch leaf is pruned", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    mockSet.mockClear();

    // addWatchSession makes the new watch leaf active; persistSessions prunes it,
    // so the persisted activeSessionId must fall back to the pre-existing agent pane.
    useWorkspaces.getState().addWatchSession("ws-1", "remote-sess-1");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toEqual(expect.objectContaining({ type: "leaf", kind: "agent" }));
    expect(saved["ws-1"].activeIndex).toBe(0);
  });

  it("closeSession persists the updated layouts without the removed session", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    mockSet.mockClear();

    useWorkspaces.getState().closeSession("ws-1", leavesOf("ws-1")[0].session.sessionId);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root).toBeNull();
  });

  it("closeSession recomputes and persists sessionCount", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1")!.sessionCount).toBe(2);
    mockSet.mockClear();

    useWorkspaces.getState().closeSession("ws-1", leavesOf("ws-1")[0].session.sessionId);

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-1")!.sessionCount).toBe(1);
    expect(mockSet.mock.calls.map(([k]) => k)).toContain("workspaces");
    const savedWorkspaces = setLastCallFor("workspaces");
    expect(savedWorkspaces.find((w: { id: string }) => w.id === "ws-1").sessionCount).toBe(1);
  });

  it("renameSession persists the updated layouts with the new name", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().renameSession("ws-1", sid, "my tab");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.name).toBe("my tab");
  });

  it("renameSession does not persist when the name is unchanged", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().renameSession("ws-1", sid, "my tab");
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().renameSession("ws-1", sid, "my tab");

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });

  it("applyDerivedTitle persists the updated layouts with the new name", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().applyDerivedTitle("ws-1", sid, "Fix the login bug");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.name).toBe("Fix the login bug");
  });

  it("applyDerivedTitle does not persist when the session already has a name", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().renameSession("ws-1", sid, "my tab");
    mockSet.mockClear();

    useWorkspaces.getState().applyDerivedTitle("ws-1", sid, "Fix the login bug");

    expect(mockSet).not.toHaveBeenCalled();
  });

  it("applyDerivedTitle is a no-op for a nonexistent sessionId", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    mockSet.mockClear();

    expect(() =>
      useWorkspaces.getState().applyDerivedTitle("ws-1", "a-nonexistent-session-id", "some title"),
    ).not.toThrow();

    expect(mockSet).not.toHaveBeenCalled();
  });

  it("flagSession persists the blueprint with the flagged field", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().flagSession("ws-1", sid, true);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.flagged).toBe(true);
  });

  it("flagSession does not persist when the flag value is unchanged", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().flagSession("ws-1", sid, true);
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().flagSession("ws-1", sid, true);

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });

  it("setHandoffNote persists the blueprint with the handoffNote field", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().setHandoffNote("ws-1", sid, "check the flaky test before merging");

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.handoffNote).toBe("check the flaky test before merging");
  });

  it("setHandoffNote does not persist when the note is unchanged", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().setHandoffNote("ws-1", sid, "check the flaky test before merging");
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().setHandoffNote("ws-1", sid, "check the flaky test before merging");

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });

  it("muteSession persists the blueprint with the muted field", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().muteSession("ws-1", sid, true);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.muted).toBe(true);
  });

  it("muteSession does not persist when the muted value is unchanged", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    useWorkspaces.getState().muteSession("ws-1", sid, true);
    const stateBefore = useWorkspaces.getState();
    mockSet.mockClear();

    useWorkspaces.getState().muteSession("ws-1", sid, true);

    expect(mockSet).not.toHaveBeenCalled();
    expect(useWorkspaces.getState()).toBe(stateBefore);
  });

  it("markClaudeSessionStarted persists the blueprint with claudeSessionStarted", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().markClaudeSessionStarted("ws-1", sid);

    expect(mockSet.mock.calls.map(([k]) => k)).toContain("saved-sessions");
    const saved = setLastCallFor("saved-sessions");
    expect(saved["ws-1"].root.claudeSessionStarted).toBe(true);
  });

  it("resetSession persists the rotated claudeSessionId", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const sid = leavesOf("ws-1")[0].session.sessionId;
    mockSet.mockClear();

    useWorkspaces.getState().resetSession("ws-1", sid);

    const saved = lastSavedSessions();
    expect(saved["ws-1"].root.claudeSessionId).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
  });

  it("dropSession persists the new session order", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().renameSession("ws-1", leavesOf("ws-1")[0].session.sessionId, "first");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().renameSession("ws-1", leavesOf("ws-1")[1].session.sessionId, "second");
    const [first, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
    mockSet.mockClear();

    useWorkspaces.getState().dropSession("ws-1", first, second, "right");

    const root = lastSavedSessions()["ws-1"].root;
    expect(root.children.map((c: { name?: string }) => c.name)).toEqual(["second", "first"]);
  });

  it("remove on a never-opened workspace prunes it from saved-sessions while writing the survivor verbatim", async () => {
    const w2Blueprint = { root: { type: "leaf", kind: "agent", name: "keep" }, activeIndex: 0 };
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "w2", name: "W2", folder: "/w2", agentId: "claude", createdAt: 1, sessionCount: 0 },
      ],
      "saved-sessions": {
        w1: { root: { type: "leaf", kind: "agent" }, activeIndex: 0 },
        w2: w2Blueprint,
      },
    });
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().layouts.w1.root).toBeNull();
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
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const [first] = leavesOf("ws-1").map((l) => l.session.sessionId);
    mockSet.mockClear();

    useWorkspaces.getState().focusSession("ws-1", first);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);

    vi.advanceTimersByTime(900);
    expect(lastSavedSessions()["ws-1"].activeIndex).toBe(0);
    vi.useRealTimers();
  });

  it("rapid focusSession calls coalesce into a single debounced write", () => {
    vi.useFakeTimers();
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const [first, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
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

// --- dropSession guards ---

describe("useWorkspaces.dropSession", () => {
  function openedWithTwo() {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    return leavesOf("ws-1").map((l) => l.session.sessionId);
  }

  it("moves the active session to the over position", () => {
    const [first, second] = openedWithTwo();
    useWorkspaces.getState().dropSession("ws-1", first, second, "right");
    const ids = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(ids[0]).toBe(second);
    expect(ids[1]).toBe(first);
  });

  it("swaps sessions in place on a center drop", () => {
    const [first, second] = openedWithTwo();
    useWorkspaces.getState().dropSession("ws-1", first, second, "center");
    const ids = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(ids).toEqual([second, first]);
  });

  it("no-ops when activeId equals overId", () => {
    const [first] = openedWithTwo();
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ws-1", first, first, "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops when activeId is not found", () => {
    openedWithTwo();
    const [, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ws-1", "unknown-id", second, "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops when overId is not found", () => {
    openedWithTwo();
    const [first] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ws-1", first, "unknown-id", "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops for unknown workspaceId", () => {
    openedWithTwo();
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ghost", before[0], before[1], "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });
});

describe("useWorkspaces.focusAdjacentPane", () => {
  function seedWithTwoPanes() {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    return leavesOf("ws-1").map((l) => l.session.sessionId);
  }

  it("focusAdjacentPane('right') focuses the right pane from the left pane", () => {
    const [left, right] = seedWithTwoPanes();
    useWorkspaces.getState().focusSession("ws-1", left);
    useWorkspaces.getState().focusAdjacentPane("right");
    expect(layoutOf("ws-1").activeSessionId).toBe(right);
  });

  it("focusAdjacentPane('left') from the right pane focuses the left pane", () => {
    const [left, right] = seedWithTwoPanes();
    useWorkspaces.getState().focusSession("ws-1", right);
    useWorkspaces.getState().focusAdjacentPane("left");
    expect(layoutOf("ws-1").activeSessionId).toBe(left);
  });

  it("focusAdjacentPane('left') when already on the leftmost pane does nothing", () => {
    const [left] = seedWithTwoPanes();
    useWorkspaces.getState().focusSession("ws-1", left);
    expect(() => useWorkspaces.getState().focusAdjacentPane("left")).not.toThrow();
    expect(layoutOf("ws-1").activeSessionId).toBe(left);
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
    expect(result.current?.root).toBeNull();
  });
});

describe("useBlockedSessionCount", () => {
  it("returns 0 when no session is blocked", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const { result } = renderHook(() => useBlockedSessionCount());
    expect(result.current).toBe(0);
  });

  it("sums blocked sessions across every open workspace, not just the active one", () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({
      workspaces: [ws1, ws2],
      activeId: "ws-1",
      layouts: {
        "ws-1": { root: null, activeSessionId: "" },
        "ws-2": { root: null, activeSessionId: "" },
      },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-2");
    const [s1a] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const [s2a] = leavesOf("ws-2").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", s1a, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-2", s2a, "blocked");

    const { result } = renderHook(() => useBlockedSessionCount());
    expect(result.current).toBe(2);
  });
});

describe("useWorkspaces.focusNextBlockedSession", () => {
  it("does nothing when there are no blocked sessions", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const before = layoutOf("ws-1").activeSessionId;
    expect(() => useWorkspaces.getState().focusNextBlockedSession()).not.toThrow();
    expect(layoutOf("ws-1").activeSessionId).toBe(before);
  });

  it("opens the owning workspace and focuses the blocked session", () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({
      workspaces: [ws1, ws2],
      activeId: "ws-1",
      layouts: {
        "ws-1": { root: null, activeSessionId: "" },
        "ws-2": { root: null, activeSessionId: "" },
      },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-2");
    const [blockedId] = leavesOf("ws-2").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-2", blockedId, "blocked");

    useWorkspaces.getState().focusNextBlockedSession();

    expect(useWorkspaces.getState().activeId).toBe("ws-2");
    expect(layoutOf("ws-2").activeSessionId).toBe(blockedId);
  });

  it("cycles to the next blocked session when already focused on one", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const [first, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", first, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-1", second, "blocked");
    useWorkspaces.getState().focusSession("ws-1", first);

    useWorkspaces.getState().focusNextBlockedSession();

    expect(layoutOf("ws-1").activeSessionId).toBe(second);
  });

  it("wraps around from the last blocked session back to the first", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const [first, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", first, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-1", second, "blocked");
    useWorkspaces.getState().focusSession("ws-1", second);

    useWorkspaces.getState().focusNextBlockedSession();

    expect(layoutOf("ws-1").activeSessionId).toBe(first);
  });
});

describe("useWorkspaces.jumpToSession", () => {
  it("opens the target workspace and focuses the given session", () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({
      workspaces: [ws1, ws2],
      activeId: "ws-1",
      layouts: {
        "ws-1": { root: null, activeSessionId: "" },
        "ws-2": { root: null, activeSessionId: "" },
      },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-2");
    const [sessionId] = leavesOf("ws-2").map((l) => l.session.sessionId);

    useWorkspaces.getState().jumpToSession("ws-2", sessionId);

    expect(useWorkspaces.getState().activeId).toBe("ws-2");
    expect(layoutOf("ws-2").activeSessionId).toBe(sessionId);
  });
});

// --- launchDefaults ---

describe("useWorkspaces.launchDefaults", () => {
  it("create stores launchDefaults and keeps them local (not in backend patch)", async () => {
    mockClient.createWorkspace.mockResolvedValue({});
    const id = await useWorkspaces.getState().create({
      name: "w", folder: "/p", agentId: "claude", launchDefaults: { model: "opus" },
    });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.launchDefaults).toEqual({ model: "opus" });
    expect(mockClient.createWorkspace).toHaveBeenCalledWith(
      expect.not.objectContaining({ launchDefaults: expect.anything() }),
    );
  });

  it("updateLaunchDefaults stores exactly what's passed", async () => {
    const id = await useWorkspaces.getState().create({ name: "w", folder: "/p", agentId: "claude" });
    await useWorkspaces.getState().updateLaunchDefaults(id, { planMode: true });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.launchDefaults).toEqual({ planMode: true });
  });

  it("updateLaunchDefaults stores an empty object as-is (does not clear to undefined)", async () => {
    const id = await useWorkspaces.getState().create({
      name: "w", folder: "/p", agentId: "claude", launchDefaults: { model: "opus" },
    });
    await useWorkspaces.getState().updateLaunchDefaults(id, {});
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.launchDefaults).toEqual({});
  });

  it("updateAccount stores the given accountId", async () => {
    const id = await useWorkspaces.getState().create({ name: "w", folder: "/p", agentId: "claude" });
    await useWorkspaces.getState().updateAccount(id, "acc-1");
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.accountId).toBe("acc-1");
  });

  it("updateAccount clears the accountId when passed undefined", async () => {
    const id = await useWorkspaces.getState().create({ name: "w", folder: "/p", agentId: "claude" });
    await useWorkspaces.getState().updateAccount(id, "acc-1");
    await useWorkspaces.getState().updateAccount(id, undefined);
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.accountId).toBeUndefined();
  });

  it("addSession resolves a new agent pane's launchOptions from workspace defaults", async () => {
    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "opus" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "opus", planMode: undefined, extraArgs: undefined });
  });

  it("addSession override beats workspace defaults", async () => {
    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "opus" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1", { model: "sonnet" });
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "sonnet", planMode: undefined, extraArgs: undefined });
  });
});

describe("board spaces", () => {
  const descriptor = {
    connectionId: "11111111-1111-4111-8111-111111111111",
    provider: "gitlab" as const,
    query: { projectId: "7" },
  };
  const boardInput = { name: "Team backlog", ...descriptor };

  function seedState(data: Record<string, unknown>) {
    useWorkspaces.setState(data as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  }

  it("createBoard adds a local-only board space and never hits the backend", async () => {
    const id = await useWorkspaces.getState().createBoard(boardInput);
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id);
    expect(ws).toMatchObject({ type: "board", name: "Team backlog", folder: "", board: descriptor });
    expect(mockClient.createWorkspace).not.toHaveBeenCalled();
    expect(mockSet.mock.calls.some(([k]) => k === "workspaces")).toBe(true);
  });

  it("updateBoardQuery replaces the stored query", async () => {
    const id = await useWorkspaces.getState().createBoard(boardInput);
    await useWorkspaces.getState().updateBoardQuery(id, { projectId: "7", state: "opened" });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id);
    expect(ws?.board?.query).toEqual({ projectId: "7", state: "opened" });
  });

  it("load backfills type:'workbench' on legacy workspaces missing a type", async () => {
    const legacy = { id: "legacy-1", name: "Old", folder: "/p", agentId: "claude", createdAt: 1, sessionCount: 0 };
    seedStore({ workspaces: [legacy] });
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "legacy-1")?.type).toBe("workbench");
  });

  it("load preserves local board spaces across a backend merge", async () => {
    const wbId = crypto.randomUUID();
    const board = { id: "board-1", type: "board", name: "Board", folder: "", agentId: "claude", board: descriptor, createdAt: 2, sessionCount: 0 };
    const cached = [makeWs({ id: wbId }), board];
    mockGet.mockImplementation((key: string) => (key === "workspaces" ? Promise.resolve(cached) : Promise.resolve(null)));
    mockClient.getWorkspaces.mockResolvedValue([makeBackendWs(wbId)]);

    await useWorkspaces.getState().load();

    const ids = useWorkspaces.getState().workspaces.map((w) => w.id);
    expect(ids).toContain("board-1");
    expect(ids).toContain(wbId);
  });

  it("remove on a board space does not call the backend", async () => {
    const id = await useWorkspaces.getState().createBoard(boardInput);
    mockClient.deleteWorkspace.mockResolvedValue(undefined);

    await useWorkspaces.getState().remove(id);

    expect(mockClient.deleteWorkspace).not.toHaveBeenCalled();
    expect(useWorkspaces.getState().workspaces.find((w) => w.id === id)).toBeUndefined();
  });

  it("open on a board space records it in recent history with type=board", () => {
    seedState({
      workspaces: [{ id: "b1", type: "board", name: "B", folder: "", agentId: "claude", board: descriptor, createdAt: 1, sessionCount: 0 }],
      history: [],
      layouts: {},
      restorable: {},
    });
    useWorkspaces.getState().open("b1");
    const history = useWorkspaces.getState().history;
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe("b1");
    expect(history[0].type).toBe("board");
  });

  it("open on a workbench records it in recent history with type=workbench", () => {
    seedState({
      workspaces: [makeWs({ id: "wb1" })],
      history: [],
      layouts: {},
      restorable: {},
    });
    useWorkspaces.getState().open("wb1");
    const history = useWorkspaces.getState().history;
    expect(history).toHaveLength(1);
    expect(history[0].id).toBe("wb1");
    expect(history[0].type).toBe("workbench");
  });

  it("opening two distinct board spaces with the same name and empty folder keeps both (id-only dedup)", () => {
    seedState({
      workspaces: [
        { id: "b1", type: "board", name: "Sprint", folder: "", agentId: "claude", board: descriptor, createdAt: 1, sessionCount: 0 },
        { id: "b2", type: "board", name: "Sprint", folder: "", agentId: "claude", board: descriptor, createdAt: 2, sessionCount: 0 },
      ],
      history: [],
      layouts: {},
      restorable: {},
    });
    useWorkspaces.getState().open("b1");
    useWorkspaces.getState().open("b2");
    expect(useWorkspaces.getState().history).toHaveLength(2);
  });

  it("updateBoardQuery leaves a non-board workspace untouched", async () => {
    seedState({ workspaces: [makeWs({ id: "wb1" })], history: [], layouts: {}, restorable: {} });
    await useWorkspaces.getState().updateBoardQuery("wb1", { projectId: "9" });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === "wb1");
    expect(ws).not.toHaveProperty("board");
  });

  it("updateBoardQuery is a no-op for an unknown id", async () => {
    const id = await useWorkspaces.getState().createBoard(boardInput);
    await useWorkspaces.getState().updateBoardQuery("nonexistent", { projectId: "9" });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id);
    expect(ws?.board?.query).toEqual({ projectId: "7" });
  });

  it("migrateWorkspace preserves an already-set board type across load", async () => {
    const board = { id: "b1", type: "board", name: "B", folder: "", agentId: "claude", board: descriptor, createdAt: 1, sessionCount: 0 };
    seedStore({ workspaces: [board] });
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "b1")?.type).toBe("board");
  });

  it("load does not push board spaces to an empty backend", async () => {
    const wbId = crypto.randomUUID();
    const board = { id: "board-1", type: "board", name: "Board", folder: "", agentId: "claude", board: descriptor, createdAt: 2, sessionCount: 0 };
    const cached = [makeWs({ id: wbId }), board];
    mockGet.mockImplementation((key: string) => (key === "workspaces" ? Promise.resolve(cached) : Promise.resolve(null)));
    mockClient.getWorkspaces.mockResolvedValue([]);
    mockClient.createWorkspace.mockResolvedValue({});

    await useWorkspaces.getState().load();

    expect(mockClient.createWorkspace).toHaveBeenCalledTimes(1);
    expect(mockClient.createWorkspace).toHaveBeenCalledWith(expect.objectContaining({ id: wbId }));
  });
});

describe("sendTicketToAgent", () => {
  const ticket = {
    id: "7/1",
    key: "PROJ-1",
    title: "Fix",
    description: "d",
    status: "opened",
    url: "https://gl/x",
    assignee: null,
    labels: [],
    parent: null,
    children: [],
    comments: [],
  };
  const instruction = "Read ./.atelier/TICKET-PROJ-1.md and start working on it.";
  const scratchMemoryPointer =
    "Check ./.atelier/scratch-memory.md for durable notes from past sessions before starting, if it exists.";

  function seed(workspaces: unknown[]) {
    useWorkspaces.setState({
      workspaces,
      history: [],
      layouts: {},
      restorable: {},
      loaded: true,
      pendingSync: [],
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  }

  beforeEach(() => {
    mockInvoke.mockReset();
    mockInvoke.mockResolvedValue(undefined);
  });

  it("writes TICKET.md and seeds an agent session in an existing workbench", async () => {
    seed([makeWs({ id: "wb1", folder: "/home/p" })]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "wb1" },
      connectionId: "conn1",
      provider: "gitlab",
    });

    expect(mockInvoke).toHaveBeenCalledWith(
      "write_atelier_file",
      expect.objectContaining({
        folder: "/home/p",
        relPath: ".atelier/TICKET-PROJ-1.md",
        content: expect.stringContaining("**Key:** PROJ-1"),
      }),
    );
    const leaves = collectLeaves(useWorkspaces.getState().layouts["wb1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.initialPrompt).toBe(`${instruction}\n\n${scratchMemoryPointer}`);
    expect(useWorkspaces.getState().activeId).toBe("wb1");
  });

  it("stamps the created session with linkedTicket", async () => {
    seed([makeWs({ id: "wb1", folder: "/home/p" })]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "wb1" },
      connectionId: "conn1",
      provider: "gitlab",
    });

    const leaves = collectLeaves(useWorkspaces.getState().layouts["wb1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.linkedTicket).toEqual({
      connectionId: "conn1",
      provider: "gitlab",
      key: "PROJ-1",
      url: "https://gl/x",
    });
  });

  it("does nothing for an unknown existing workspace id", async () => {
    seed([]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "nope" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("creates a new workbench, writes the file, and seeds the session", async () => {
    seed([]);
    mockClient.createWorkspace.mockResolvedValue({});
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "new", name: "New", folder: "/tmp/x", agentId: "claude" },
      connectionId: "conn1",
      provider: "gitlab",
    });

    const ws = useWorkspaces.getState().workspaces.find((w) => w.folder === "/tmp/x");
    expect(ws).toBeDefined();
    expect(mockInvoke).toHaveBeenCalledWith("write_atelier_file", expect.objectContaining({ folder: "/tmp/x" }));
    const leaves = collectLeaves(useWorkspaces.getState().layouts[ws!.id].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.initialPrompt).toBe(`${instruction}\n\n${scratchMemoryPointer}`);
    expect(agentLeaf.session.linkedTicket?.key).toBe("PROJ-1");
  });

  it("refuses a remote workbench (local command can't write a remote folder)", async () => {
    seed([makeWs({ id: "wb1", folder: "/home/p", remoteHost: "host" })]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "wb1" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("refuses a board space target", async () => {
    seed([{ id: "b1", type: "board", name: "B", folder: "", agentId: "claude", board: { connectionId: "c", provider: "gitlab", query: {} }, createdAt: 1, sessionCount: 0 }]);
    await useWorkspaces.getState().sendTicketToAgent({
      ticket,
      target: { kind: "existing", workspaceId: "b1" },
      connectionId: "conn1",
      provider: "gitlab",
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});

describe("preview actions", () => {
  beforeEach(() => {
    mockGet.mockResolvedValue(null);
    mockSet.mockResolvedValue(undefined);
    mockSave.mockResolvedValue(undefined);
    mockToast.mockClear();
    mockToast.dismiss.mockClear();
    useWorkspaces.setState({
      workspaces: [
        {
          id: "ws-1",
          type: "workbench" as const,
          name: "My Project",
          folder: "/home/user/project",
          agentId: "claude" as const,
          createdAt: Date.now(),
          sessionCount: 0,
        },
      ],
      history: [],
      activeId: undefined,
      layouts: {},
      restorable: {},
      loaded: true,
      pendingSync: [],
      previewDetections: {},
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  });

  describe("setDetectedPreviewUrl", () => {
    it("sets detectedUrl in previewDetections", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(useWorkspaces.getState().previewDetections["ws-1"]).toBe("http://localhost:5173");
    });

    it("fires a toast with the detected URL", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(mockToast).toHaveBeenCalledOnce();
      const [msg, opts] = mockToast.mock.calls[0];
      expect(msg).toContain("Dev server detected");
      expect(opts.action.label).toBe("Open preview");
    });

    it("is a no-op when the same URL is already detected (no duplicate toast)", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(mockToast).toHaveBeenCalledOnce();
    });

    it("dismisses the toast when Open preview is clicked", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      const [, opts] = mockToast.mock.calls[0];
      opts.action.onClick();
      expect(mockToast.dismiss).toHaveBeenCalledWith("toast-id-1");
    });

    it("is a no-op when the workspace already has that URL open as its active preview pane", () => {
      useWorkspaces.getState().open("ws-1");
      useWorkspaces.getState().openPreviewPane("ws-1", "http://localhost:5173");
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(mockToast).not.toHaveBeenCalled();
    });
  });
});

// --- stepResize() ---

function leaf(sessionId: string): LeafNode {
  return {
    id: `node-${sessionId}`,
    type: "leaf",
    session: { sessionId, kind: "agent", status: "idle" },
  };
}

function hsplit(id: string, children: PaneNode[]): SplitNode {
  return { id, type: "split", direction: "horizontal", children, sizes: children.map(() => 1 / children.length) };
}

describe("useWorkspaces.stepResize", () => {
  function seedLayout(wsId: string, root: PaneNode) {
    useWorkspaces.setState((s) => ({
      ...s,
      layouts: { ...s.layouts, [wsId]: { root, activeSessionId: "" } },
    }));
  }

  it("no-ops when the workspace has no layout", () => {
    useWorkspaces.getState().stepResize("no-such-ws", "s1", "horizontal", 1);
    expect(useWorkspaces.getState().layouts["no-such-ws"]).toBeUndefined();
  });

  it("no-ops when there is no ancestor split for the given axis (single leaf)", () => {
    const wsId = crypto.randomUUID();
    const root = leaf("s1");
    seedLayout(wsId, root);
    const before = useWorkspaces.getState().layouts[wsId].root;
    useWorkspaces.getState().stepResize(wsId, "s1", "horizontal", 1);
    expect(useWorkspaces.getState().layouts[wsId].root).toBe(before);
  });

  it("grows the first (non-last) child when direction is +1", () => {
    const wsId = crypto.randomUUID();
    seedLayout(wsId, hsplit("h1", [leaf("s1"), leaf("s2")]));
    useWorkspaces.getState().stepResize(wsId, "s1", "horizontal", 1);
    const newRoot = useWorkspaces.getState().layouts[wsId].root as SplitNode;
    expect(newRoot.sizes[0]).toBeGreaterThan(0.5);
    expect(newRoot.sizes[1]).toBeLessThan(0.5);
  });

  it("grows the last child when direction is +1 (sign-flip)", () => {
    const wsId = crypto.randomUUID();
    seedLayout(wsId, hsplit("h1", [leaf("s1"), leaf("s2")]));
    useWorkspaces.getState().stepResize(wsId, "s2", "horizontal", 1);
    const newRoot = useWorkspaces.getState().layouts[wsId].root as SplitNode;
    expect(newRoot.sizes[1]).toBeGreaterThan(0.5);
    expect(newRoot.sizes[0]).toBeLessThan(0.5);
  });

  it("shrinks the first child when direction is -1", () => {
    const wsId = crypto.randomUUID();
    seedLayout(wsId, hsplit("h1", [leaf("s1"), leaf("s2")]));
    useWorkspaces.getState().stepResize(wsId, "s1", "horizontal", -1);
    const newRoot = useWorkspaces.getState().layouts[wsId].root as SplitNode;
    expect(newRoot.sizes[0]).toBeLessThan(0.5);
    expect(newRoot.sizes[1]).toBeGreaterThan(0.5);
  });

  it("clamps at minimum fraction and does not corrupt layout when already at minimum", () => {
    const wsId = crypto.randomUUID();
    const root = hsplit("h1", [leaf("s1"), leaf("s2")]);
    root.sizes = [0.1, 0.9]; // s1 is already at KEYBOARD_MIN_FRACTION
    seedLayout(wsId, root);
    // Attempting to shrink s1 further should clamp — sizes must stay valid
    useWorkspaces.getState().stepResize(wsId, "s1", "horizontal", -1);
    const newRoot = useWorkspaces.getState().layouts[wsId].root as SplitNode;
    expect(newRoot.sizes[0]).toBeGreaterThanOrEqual(0.1);
    expect(newRoot.sizes[0] + newRoot.sizes[1]).toBeCloseTo(1);
  });
});

describe("subscribeWithSelector middleware", () => {
  it("fires a selector-scoped subscription only when the selected slice changes", () => {
    const listener = vi.fn();
    const unsubscribe = useWorkspaces.subscribe((s) => s.layouts, listener);

    useWorkspaces.setState((s) => ({
      layouts: { ...s.layouts, ws1: { root: leaf("s1"), activeSessionId: "s1" } },
    }));
    expect(listener).toHaveBeenCalledTimes(1);

    useWorkspaces.setState({ activeId: "ws1" });
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    useWorkspaces.setState((s) => ({
      layouts: { ...s.layouts, ws2: { root: leaf("s2"), activeSessionId: "s2" } },
    }));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

