import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { collectLeaves, findLeaf, makeLeaf } from "@/lib/paneTree";
import { ptyIdFor, type PaneNode, type LeafNode, type SplitNode, type Session, type SessionAttention } from "@/lib/workspaceTypes";
import { useDiffReviews } from "./diffReviews";
import { useRecentFiles } from "./recentFiles";
import { useSettings } from "./settings";
import * as backgroundShellDetector from "@/lib/backgroundShellDetector";
import * as remoteBackgroundShellDetector from "@/lib/remoteBackgroundShellDetector";
import * as statusEventCorrelation from "@/lib/statusEventCorrelation";
import type { SessionEvent } from "@/lib/sessionStatus";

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

const { mockToast } = vi.hoisted(() => ({
  mockToast: Object.assign(vi.fn().mockReturnValue("toast-id-1"), {
    dismiss: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast: mockToast }));

const {
  useWorkspaces,
  useActiveWorkspace,
  useActiveLayout,
  useBlockedSessionCount,
  useAgentTarget,
  collectBlockedQueue,
  collectSessionIds,
  findOrCreateProjectByFolder,
  useSessionStatusMap,
  useSessionUnreadMap,
  useActiveSessionAccountId,
} = await import("./workspaces");
const { useProjects } = await import("./projects");
const { closedPaneToastId, useClosedPanes } = await import("./closedPanes");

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
    openRequest: 0,
    layouts: {},
    restorable: {},
    lastFocusedTerminalPane: {},
    attachHoverPtyId: null,
    windowFocused: true,
    loaded: false,
    loadError: null,
    previewDetections: {},
  } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  useProjects.setState({ projects: [], loaded: false });
}

function seedStore(data: Record<string, unknown>) {
  mockGet.mockImplementation((key: string) => Promise.resolve(data[key] ?? null));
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
    projectId: "p1",
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  reset();
  mockGet.mockReset();
  mockSet.mockReset();
  mockSave.mockReset();
});

// --- load() ---

describe("useWorkspaces.load", () => {
  it("loads from local cache immediately and sets loaded=true", async () => {
    const cached = [makeWs()];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });

    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().loaded).toBe(true);
    expect(useWorkspaces.getState().loadError).toBeNull();
  });

  it("records a load failure instead of leaving the boot spinner on forever", async () => {
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.reject(new Error("disk broke"));
      return Promise.resolve(null);
    });

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().loaded).toBe(false);
    expect(useWorkspaces.getState().loadError).toBe("disk broke");
  });

  it("clears the previous load error when Retry succeeds", async () => {
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.reject(new Error("disk broke"));
      return Promise.resolve(null);
    });
    await useWorkspaces.getState().load();

    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([makeWs()]);
      return Promise.resolve(null);
    });
    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().loaded).toBe(true);
    expect(useWorkspaces.getState().loadError).toBeNull();
  });

  it("loads pre-multi-root cached workspaces (no `folders` key) without error", async () => {
    const legacy = makeWs();
    delete (legacy as { folders?: string[] }).folders;
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([legacy]);
      return Promise.resolve(null);
    });

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().loaded).toBe(true);
    expect(useWorkspaces.getState().workspaces[0].folders).toBeUndefined();
  });

  it("preserves a cached workspace's `folders`", async () => {
    const cached = [makeWs({ folders: ["/repo/frontend", "/repo/backend"] })];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().workspaces[0].folders).toEqual(["/repo/frontend", "/repo/backend"]);
  });

  it("restores the previously active workspace", async () => {
    const id = crypto.randomUUID();
    const ws = makeWs({ id });
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve([ws]);
      if (key === "active-workspace") return Promise.resolve(id);
      return Promise.resolve(null);
    });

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

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("stays deactivated when no workspace was previously active", async () => {
    const cached = [makeWs()];
    mockGet.mockImplementation((key: string) => {
      if (key === "workspaces") return Promise.resolve(cached);
      return Promise.resolve(null);
    });

    await useWorkspaces.getState().load();

    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("load() reads saved-sessions into restorable without mounting sessions", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": { w1: { root: { type: "leaf", kind: "agent", name: "build" }, activeIndex: 0 } },
    });
    await useWorkspaces.getState().load();
    const s = useWorkspaces.getState();
    expect(s.restorable.w1).toEqual({ root: { type: "leaf", kind: "agent", name: "build", agentId: "claude" }, activeIndex: 0 });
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
      root: { type: "leaf", kind: "agent", name: "build", agentId: "claude" },
      activeIndex: 0,
    });
  });
});

// --- load() project migration (migrateToProjects) ---

describe("useWorkspaces.load — legacy workspaces migrate to Projects", () => {
  it("backfills a projectId derived from the folder-name heuristic when no groupOverride is set", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/home/me/atelier-ai", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    });
    await useWorkspaces.getState().load();
    const ws = useWorkspaces.getState().workspaces[0];
    expect(ws.projectId).toBeTruthy();
    const project = useProjects.getState().projects.find((p) => p.id === ws.projectId);
    expect(project?.name).toBe("atelier-ai");
    expect(project?.folders).toEqual(["/home/me/atelier-ai"]);
    expect(project?.defaultAgentId).toBe("claude");
  });

  it("uses the legacy groupOverride as the project name when present, and strips groupOverride from the workspace", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/home/me/repo", agentId: "claude", createdAt: 1, sessionCount: 0, groupOverride: "Personal" }],
    });
    await useWorkspaces.getState().load();
    const ws = useWorkspaces.getState().workspaces[0] as { groupOverride?: string; projectId: string };
    expect(ws.groupOverride).toBeUndefined();
    const project = useProjects.getState().projects.find((p) => p.id === ws.projectId);
    expect(project?.name).toBe("Personal");
  });

  it("merges legacy workspaces sharing an explicit groupOverride into one project across different folders, within the same migration batch", async () => {
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/repo/api", agentId: "claude", createdAt: 1, sessionCount: 0, groupOverride: "Personal" },
        { id: "w2", name: "W2", folder: "/repo/frontend", agentId: "opencode", createdAt: 2, sessionCount: 0, groupOverride: "Personal" },
      ],
    });
    await useWorkspaces.getState().load();
    const [w1, w2] = useWorkspaces.getState().workspaces;
    expect(w1.projectId).toBe(w2.projectId);
    expect(useProjects.getState().projects).toHaveLength(1);
    expect(useProjects.getState().projects[0]).toMatchObject({ name: "Personal", folders: ["/repo/api", "/repo/frontend"] });
  });

  it("does not let an explicit groupOverride reuse a pre-existing project purely by name — only projects created earlier in the same batch", async () => {
    seedStore({
      projects: [{ id: "existing", name: "Personal", folders: ["/repo/other"], defaultAgentId: "claude", createdAt: 0 }],
      workspaces: [{ id: "w1", name: "W1", folder: "/repo/api", agentId: "claude", createdAt: 1, sessionCount: 0, groupOverride: "Personal" }],
    });
    await useWorkspaces.getState().load();
    const ws = useWorkspaces.getState().workspaces[0];
    expect(ws.projectId).not.toBe("existing");
    expect(useProjects.getState().projects).toHaveLength(2);
  });

  it("keeps legacy workspaces with the same derived label but different folders as separate projects", async () => {
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/repo/atelier-ai", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "w2", name: "W2", folder: "/other/atelier-ai", agentId: "opencode", createdAt: 2, sessionCount: 0 },
      ],
    });
    await useWorkspaces.getState().load();
    const [w1, w2] = useWorkspaces.getState().workspaces;
    expect(w1.projectId).not.toBe(w2.projectId);
    expect(useProjects.getState().projects).toHaveLength(2);
  });

  it("merges legacy workspaces that share a folder into one project even when their derived labels differ", async () => {
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/repo/atelier-ai", agentId: "claude", createdAt: 1, sessionCount: 0, groupOverride: "Alpha" },
        { id: "w2", name: "W2", folder: "/repo/atelier-ai", agentId: "opencode", createdAt: 2, sessionCount: 0, groupOverride: "Beta" },
      ],
    });
    await useWorkspaces.getState().load();
    const [w1, w2] = useWorkspaces.getState().workspaces;
    expect(w1.projectId).toBe(w2.projectId);
    expect(useProjects.getState().projects).toHaveLength(1);
  });

  it("keeps legacy workspaces with the same label but different hosts in separate projects", async () => {
    seedStore({
      workspaces: [
        { id: "w1", name: "W1", folder: "/repo/api", agentId: "claude", createdAt: 1, sessionCount: 0 },
        { id: "w2", name: "W2", folder: "/repo/api", agentId: "claude", createdAt: 2, sessionCount: 0, remoteHost: "prod" },
      ],
    });
    await useWorkspaces.getState().load();
    const [w1, w2] = useWorkspaces.getState().workspaces;
    expect(w1.projectId).not.toBe(w2.projectId);
    expect(useProjects.getState().projects).toHaveLength(2);
  });

  it("reuses an existing project that already owns the workspace's folder, even under a different name", async () => {
    seedStore({
      projects: [{ id: "existing", name: "CustomName", folders: ["/repo/atelier-ai"], defaultAgentId: "claude", createdAt: 0 }],
      workspaces: [{ id: "w1", name: "W1", folder: "/repo/atelier-ai", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    });
    await useWorkspaces.getState().load();
    const ws = useWorkspaces.getState().workspaces[0];
    expect(ws.projectId).toBe("existing");
    expect(useProjects.getState().projects).toHaveLength(1);
  });

  it("does not reuse a project with a matching label if the workspace's folder isn't part of it — creates a separate project instead", async () => {
    seedStore({
      projects: [{ id: "existing", name: "atelier-ai", folders: ["/repo/atelier-ai"], defaultAgentId: "claude", createdAt: 0 }],
      workspaces: [{ id: "w1", name: "W1", folder: "/other/atelier-ai", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    });
    await useWorkspaces.getState().load();
    const ws = useWorkspaces.getState().workspaces[0];
    expect(ws.projectId).not.toBe("existing");
    expect(useProjects.getState().projects).toHaveLength(2);
  });

  it("does not re-migrate workspaces that already have a projectId", async () => {
    seedStore({ workspaces: [makeWs({ id: "w1", projectId: "p1" })] });
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().workspaces[0].projectId).toBe("p1");
    expect(useProjects.getState().projects).toHaveLength(0);
  });

  it("drops legacy board-type workspaces instead of coercing them into a broken workbench", async () => {
    seedStore({
      workspaces: [
        { id: "w1", type: "board", name: "Old Board", folder: "", agentId: "claude", createdAt: 1, sessionCount: 0 },
        makeWs({ id: "w2" }),
      ],
    });
    await useWorkspaces.getState().load();
    const ids = useWorkspaces.getState().workspaces.map((w) => w.id);
    expect(ids).toEqual(["w2"]);
  });

  it("drops legacy board-type history snapshots", async () => {
    seedStore({
      "workspace-history": [
        { id: "h1", type: "board", name: "Old Board", folder: "", agentId: "claude", lastOpenedAt: 1 },
        { id: "h2", name: "Old Session", folder: "/repo", agentId: "claude", lastOpenedAt: 2 },
      ],
    });
    await useWorkspaces.getState().load();
    const ids = useWorkspaces.getState().history.map((h) => h.id);
    expect(ids).toEqual(["h2"]);
  });

  it("fails soft — sets loaded=true even when the migration throws", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/repo/api", agentId: "claude", createdAt: 1, sessionCount: 0 }],
    });
    const createSpy = vi.spyOn(useProjects.getState(), "create").mockRejectedValueOnce(new Error("disk full"));
    await useWorkspaces.getState().load();
    expect(useWorkspaces.getState().loaded).toBe(true);
    expect(useWorkspaces.getState().workspaces[0].projectId).toBeUndefined();
    createSpy.mockRestore();
  });
});

describe("findOrCreateProjectByFolder", () => {
  it("creates a new project when none owns the folder", async () => {
    seedStore({});
    const id = await findOrCreateProjectByFolder("/repo/atelier-ai", "claude");
    const project = useProjects.getState().projects.find((p) => p.id === id);
    expect(project).toMatchObject({ name: "atelier-ai", host: undefined, defaultAgentId: "claude" });
  });

  it("reuses the project that already owns the folder, even under a different name", async () => {
    seedStore({
      projects: [{ id: "existing", name: "CustomName", folders: ["/repo/atelier-ai"], defaultAgentId: "claude", createdAt: 0 }],
    });
    await useProjects.getState().load();
    const id = await findOrCreateProjectByFolder("/repo/atelier-ai", "claude");
    expect(id).toBe("existing");
    expect(useProjects.getState().projects).toHaveLength(1);
  });

  it("does not match a project with the same derived label if the folder isn't part of it — creates a separate project instead", async () => {
    seedStore({
      projects: [{ id: "existing", name: "atelier-ai", folders: ["/repo/atelier-ai"], defaultAgentId: "claude", createdAt: 0 }],
    });
    await useProjects.getState().load();
    const id = await findOrCreateProjectByFolder("/other/atelier-ai", "claude");
    expect(id).not.toBe("existing");
    expect(useProjects.getState().projects).toHaveLength(2);
    expect(useProjects.getState().projects.find((p) => p.id === "existing")?.folders).toEqual(["/repo/atelier-ai"]);
  });

  it("treats the same folder path on a different host as a different project", async () => {
    seedStore({
      projects: [{ id: "local", name: "api", folders: ["/repo/api"], defaultAgentId: "claude", createdAt: 0 }],
    });
    await useProjects.getState().load();
    const id = await findOrCreateProjectByFolder("/repo/api", "claude", "prod");
    expect(id).not.toBe("local");
    expect(useProjects.getState().projects).toHaveLength(2);
  });
});

// --- create() ---

describe("useWorkspaces.create", () => {
  it("adds workspace to state and returns its id", async () => {
    const id = await useWorkspaces.getState().create({
      name: "New WS",
      folder: "/tmp/ws",
      agentId: "claude",
      projectId: "p1",
    });
    expect(useWorkspaces.getState().workspaces).toHaveLength(1);
    expect(useWorkspaces.getState().workspaces[0].id).toBe(id);
  });

  it("stores `folders` locally", async () => {
    const id = await useWorkspaces.getState().create({
      name: "W",
      folder: "/repo/frontend",
      folders: ["/repo/backend", "/repo/shared"],
      agentId: "claude",
      projectId: "p1",
    });
    expect(useWorkspaces.getState().workspaces[0].folders).toEqual(["/repo/backend", "/repo/shared"]);
    expect(mockSet).toHaveBeenCalledWith(
      "workspaces",
      expect.arrayContaining([expect.objectContaining({ id, folders: ["/repo/backend", "/repo/shared"] })]),
    );
  });

  it("leaves folders undefined when not provided", async () => {
    await useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude", projectId: "p1" });
    expect(useWorkspaces.getState().workspaces[0].folders).toBeUndefined();
  });

  it("rolls the workspace back out of state and rethrows when persisting fails", async () => {
    mockSet.mockResolvedValue(undefined);
    mockSave.mockRejectedValueOnce(new Error("disk full"));
    await expect(
      useWorkspaces.getState().create({ name: "W", folder: "/f", agentId: "claude", projectId: "p1" }),
    ).rejects.toThrow("disk full");
    expect(useWorkspaces.getState().workspaces).toEqual([]);
    expect(mockSet).toHaveBeenLastCalledWith("workspaces", []);
  });
});

// --- rename() ---

describe("useWorkspaces.rename", () => {
  it("updates workspace name in state", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().rename("ws-1", "Renamed");
    expect(useWorkspaces.getState().workspaces[0].name).toBe("Renamed");
  });
});

// --- togglePin() ---

describe("useWorkspaces.togglePin", () => {
  it("pins an unpinned workspace locally without calling backend", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().togglePin("ws-1");

    expect(useWorkspaces.getState().workspaces[0].pinned).toBe(true);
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

// --- setProject() ---

describe("useWorkspaces.setProject", () => {
  it("sets a workspace's project id locally", async () => {
    const ws = makeWs({ id: "ws-1", projectId: "p1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setProject("ws-1", "p2");

    expect(useWorkspaces.getState().workspaces[0].projectId).toBe("p2");
  });

  it("persists the updated workspaces to the local cache", async () => {
    const ws = makeWs({ id: "ws-1", projectId: "p1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setProject("ws-1", "p2");

    expect(mockSet).toHaveBeenCalledWith("workspaces", [{ ...ws, projectId: "p2" }]);
  });

  it("leaves other workspaces untouched", async () => {
    const ws1 = makeWs({ id: "ws-1", projectId: "p1" });
    const ws2 = makeWs({ id: "ws-2", projectId: "p1" });
    useWorkspaces.setState({ workspaces: [ws1, ws2] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().setProject("ws-1", "p2");

    expect(useWorkspaces.getState().workspaces.find((w) => w.id === "ws-2")?.projectId).toBe("p1");
  });
});

// --- updateAgent() ---

describe("useWorkspaces.updateAgent", () => {
  it("updates agentId in state", async () => {
    const ws = makeWs({ id: "ws-1", agentId: "claude" as const });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().updateAgent("ws-1", "claude");
    expect(useWorkspaces.getState().workspaces[0].agentId).toBe("claude");
  });
});

// --- remove() ---

describe("useWorkspaces.remove", () => {
  it("removes workspace from state", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().remove("ws-1");
    expect(useWorkspaces.getState().workspaces).toHaveLength(0);
  });

  it("clears the removed workspace's per-workspace layout state (#274)", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    const clearWorkspaceLayout = vi.spyOn(useSettings.getState(), "clearWorkspaceLayout").mockResolvedValue(undefined);

    await useWorkspaces.getState().remove("ws-1");

    expect(clearWorkspaceLayout).toHaveBeenCalledWith("ws-1");
    clearWorkspaceLayout.mockRestore();
  });

  it("clears activeId when the active workspace is removed", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);

    await useWorkspaces.getState().remove("ws-1");
    expect(useWorkspaces.getState().activeId).toBeUndefined();
  });

  it("clears the persisted active workspace when the active workspace is removed", async () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
    } as Parameters<typeof useWorkspaces.setState>[0]);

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

    await useWorkspaces.getState().remove("ws-2");
    expect(mockSet).not.toHaveBeenCalledWith("active-workspace", expect.anything());
  });

  it("clears scrollback for every pane in the removed workspace's layout", async () => {
    const ws = makeWs({ id: "ws-1" });
    const leafA = makeLeaf({ sessionId: "s-a", kind: "agent", status: "idle", scrollbackId: "sb-a" } as Session);
    const leafB = makeLeaf({ sessionId: "s-b", kind: "agent", status: "idle", scrollbackId: "sb-b" } as Session);
    useWorkspaces.setState({
      workspaces: [ws],
      layouts: { "ws-1": { root: { id: "split", type: "split", direction: "horizontal", children: [leafA, leafB], sizes: [0.5, 0.5] } as PaneNode, activeSessionId: "s-a" } },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    mockInvoke.mockClear();

    await useWorkspaces.getState().remove("ws-1");

    expect(mockInvoke).toHaveBeenCalledWith("scrollback_clear", { id: "sb-a" });
    expect(mockInvoke).toHaveBeenCalledWith("scrollback_clear", { id: "sb-b" });
  });

  it("tears down the Rust PTY and status watcher for every session in a removed workspace that wasn't the active one, without any pane ever mounting (#455)", async () => {
    const removed = makeWs({ id: "ws-1" });
    const active = makeWs({ id: "ws-2" });
    const leafA = makeLeaf({ sessionId: "s-a", kind: "agent", status: "idle" } as Session);
    const leafB = makeLeaf({ sessionId: "s-b", kind: "agent", status: "idle" } as Session);
    useWorkspaces.setState({
      workspaces: [removed, active],
      activeId: "ws-2",
      layouts: {
        "ws-1": { root: { id: "split", type: "split", direction: "horizontal", children: [leafA, leafB], sizes: [0.5, 0.5] } as PaneNode, activeSessionId: "s-a" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    const ptyIdA = ptyIdFor(leafA.session);
    const ptyIdB = ptyIdFor(leafB.session);
    mockInvoke.mockClear();
    const stopTracking = vi.spyOn(backgroundShellDetector, "stopTracking");
    const stopRemoteTracking = vi.spyOn(remoteBackgroundShellDetector, "stopTracking");
    const clearPendingState = vi.spyOn(statusEventCorrelation, "clearPendingState");

    await useWorkspaces.getState().remove("ws-1");

    for (const ptyId of [ptyIdA, ptyIdB]) {
      expect(mockInvoke).toHaveBeenCalledWith("pty_kill", { id: ptyId });
      expect(mockInvoke).toHaveBeenCalledWith("status_watch_stop", { id: ptyId });
      expect(mockInvoke).toHaveBeenCalledWith("status_watch_remote_stop", { id: ptyId });
      expect(stopTracking).toHaveBeenCalledWith(ptyId);
      expect(stopRemoteTracking).toHaveBeenCalledWith(ptyId);
      expect(clearPendingState).toHaveBeenCalledWith(ptyId);
    }
    stopTracking.mockRestore();
    stopRemoteTracking.mockRestore();
    clearPendingState.mockRestore();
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

  it("gives panes saved before per-pane agents their workspace's agent", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "opencode", projectId: "p1", createdAt: 1, sessionCount: 0 }],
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
    const leaves = collectLeaves(useWorkspaces.getState().layouts.w1.root);
    expect(leaves[0].session.agentId).toBe("opencode");
    expect(leaves[1].session.agentId).toBeUndefined();
  });

  it("migrates an un-opened workspace's panes at load, so a later default change does not re-route them", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": { w1: { root: { type: "leaf", kind: "agent" }, activeIndex: 0 } },
    });
    await useWorkspaces.getState().load();
    await useWorkspaces.getState().updateAgent("w1", "opencode");
    useWorkspaces.getState().open("w1");
    expect(collectLeaves(useWorkspaces.getState().layouts.w1.root)[0].session.agentId).toBe("claude");
  });

  it("restores a Claude pane and an OpenCode pane side by side in one workspace", async () => {
    seedStore({
      workspaces: [{ id: "w1", name: "W1", folder: "/w1", agentId: "claude", projectId: "p1", createdAt: 1, sessionCount: 0 }],
      "saved-sessions": {
        w1: {
          root: {
            type: "split", direction: "horizontal", sizes: [0.5, 0.5],
            children: [
              { type: "leaf", kind: "agent", agentId: "claude", claudeSessionId: "c-1", claudeSessionStarted: true },
              { type: "leaf", kind: "agent", agentId: "opencode", claudeSessionId: "o-1", claudeSessionStarted: true },
            ],
          },
          activeIndex: 0,
        },
      },
    });
    await useWorkspaces.getState().load();
    useWorkspaces.getState().open("w1");
    const sessions = collectLeaves(useWorkspaces.getState().layouts.w1.root).map((l) => l.session);
    expect(sessions.map((s) => [s.agentId, s.claudeSessionId, s.claudeSessionStarted])).toEqual([
      ["claude", "c-1", true],
      ["opencode", "o-1", true],
    ]);
  });

  it("persistSessions keeps an un-opened workspace's blueprint intact", async () => {
    const w2Blueprint = { root: { type: "leaf", kind: "agent", name: "keep", agentId: "claude" }, activeIndex: 0 };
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

  it("bumps openRequest, even when re-opening the workspace that's already active", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().open("ws-1");
    expect(useWorkspaces.getState().openRequest).toBe(1);

    useWorkspaces.getState().open("ws-1");
    expect(useWorkspaces.getState().openRequest).toBe(2);
  });

  it("does not bump openRequest for an unknown id", () => {
    useWorkspaces.getState().open("ghost");
    expect(useWorkspaces.getState().openRequest).toBe(0);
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

  it("addSession leaves initialPrompt undefined when no instruction is given", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)[0].session.initialPrompt).toBeUndefined();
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

  it("addSession gives a new agent pane the workspace's default agent", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)[0].session.agentId).toBe("claude");
  });

  it("addSession opens an agent other than the default when one is picked", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id, undefined, undefined, "opencode");
    expect(leavesOf(id).map((l) => l.session.agentId)).toEqual(["claude", "opencode"]);
  });

  it("addTerminalSession carries no agent", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    expect(leavesOf(id)[0].session.agentId).toBeUndefined();
  });

  it("splitPane gives the new agent pane the agent of the pane it splits", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id, undefined, undefined, "opencode");
    const first = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().splitPane(id, first, "horizontal", "agent");
    expect(leavesOf(id).map((l) => l.session.agentId)).toEqual(["opencode", "opencode"]);
  });

  it("splitPane off a terminal pane falls back to the workspace's default agent", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    const first = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().splitPane(id, first, "horizontal", "agent");
    expect(leavesOf(id)[1].session.agentId).toBe("claude");
  });

  it("persists each pane's agent in the restore blueprint", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id, undefined, undefined, "opencode");
    const saved = lastSavedSessions()[id];
    expect(saved.root.children.map((c: { agentId?: string }) => c.agentId)).toEqual(["claude", "opencode"]);
  });

  it("changing the workspace's default agent leaves existing panes on their agent", async () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    await useWorkspaces.getState().updateAgent(id, "opencode");
    expect(leavesOf(id)[0].session.agentId).toBe("claude");
    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)[1].session.agentId).toBe("opencode");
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

  it("runScript carries a remote invocation/folder onto the session for later rebuilding (#422)", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().runScript(id, {
      name: "dev",
      command: "ssh",
      args: ["-t", "host", "bash -s"],
      cwd: undefined,
      stdin: "export FOO='bar'; cd '/repo' && npm run dev\n",
      invocation: "npm run dev",
      folder: "/repo",
    });
    const leaf = leavesOf(id)[0];
    expect(leaf.session.scriptInvocation).toBe("npm run dev");
    expect(leaf.session.scriptFolder).toBe("/repo");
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

  describe("closed panes", () => {
    const closedPanes = () => useClosedPanes.getState().panes;
    const clearedScrollbacks = () =>
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "scrollback_clear").map(([, args]) => args.id);

    beforeEach(() => {
      useClosedPanes.setState({ panes: [] });
      mockInvoke.mockClear();
    });

    function closeNewAgent(id: string) {
      useWorkspaces.getState().addSession(id);
      const { session } = findLeaf(layoutOf(id).root, layoutOf(id).activeSessionId)!;
      useWorkspaces.getState().closeSession(id, session.sessionId);
      return session;
    }

    it("closeSession keeps an agent or terminal pane and its scrollback for a reopen", () => {
      const id = seedActiveWorkspace();
      const agent = closeNewAgent(id);
      useWorkspaces.getState().addTerminalSession(id);
      const terminal = leavesOf(id)[0].session;
      useWorkspaces.getState().closeSession(id, terminal.sessionId);

      expect(closedPanes()).toMatchObject([
        { id: terminal.sessionId, workspaceId: id, label: "SHELL", agentId: undefined },
        { id: agent.sessionId, workspaceId: id, label: "#01", agentId: "claude" },
      ]);
      expect(clearedScrollbacks()).toEqual([]);
    });

    it.each(["script", "log"] as const)("closeSession discards a %s pane, which would run its command again", (kind) => {
      const id = seedActiveWorkspace();
      const leaf = makeLeaf({ sessionId: "s1", kind, status: "idle", scrollbackId: "sb1" });
      useWorkspaces.setState({ layouts: { [id]: { root: leaf, activeSessionId: "s1" } } });
      useWorkspaces.getState().closeSession(id, "s1");
      expect(closedPanes()).toEqual([]);
      expect(clearedScrollbacks()).toEqual(["sb1"]);
    });

    it("keeps the last ten and deletes the scrollback of the one that falls off", () => {
      const id = seedActiveWorkspace();
      const sessions = Array.from({ length: 11 }, () => closeNewAgent(id));
      expect(closedPanes().map((p) => p.id)).toEqual(sessions.slice(1).reverse().map((s) => s.sessionId));
      expect(clearedScrollbacks()).toEqual([sessions[0].scrollbackId]);
    });

    it("gives a closed pane to one caller only", () => {
      const { sessionId } = closeNewAgent(seedActiveWorkspace());
      expect(useClosedPanes.getState().take(sessionId)?.id).toBe(sessionId);
      expect(useClosedPanes.getState().take(sessionId)).toBeUndefined();
    });

    it("forgets the closed panes of a deleted workspace and adds none for its open ones", () => {
      const id = seedActiveWorkspace();
      const closed = closeNewAgent(id);
      useWorkspaces.getState().addSession(id);
      const open = leavesOf(id)[0].session;
      useWorkspaces.getState().remove(id);
      expect(closedPanes()).toEqual([]);
      expect(clearedScrollbacks().sort()).toEqual([closed.scrollbackId, open.scrollbackId].sort());
    });

    it("resetSession adds no closed pane", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      useWorkspaces.getState().resetSession(id, leavesOf(id)[0].session.sessionId);
      expect(closedPanes()).toEqual([]);
    });

    it("reopenSession puts the pane back where it was, active, without its first prompt", () => {
      const id = seedActiveWorkspace();
      const other = makeWs();
      const root: SplitNode = {
        id: "split", type: "split", direction: "vertical", sizes: [0.7, 0.3],
        children: [
          makeLeaf({
            sessionId: "s1", kind: "agent", status: "working", name: "api tests", agentId: "codex", flagged: true, muted: true,
            launchOptions: { model: "gpt" }, handoffNote: "note", scrollbackId: "sb1", initialPrompt: "run them",
          }),
          makeLeaf({ sessionId: "s2", kind: "terminal", status: "idle" }),
        ],
      };
      useWorkspaces.setState((s) => ({
        workspaces: [...s.workspaces, other], layouts: { [id]: { root, activeSessionId: "s1" } },
      }));
      useWorkspaces.getState().closeSession(id, "s1");
      useWorkspaces.getState().open(other.id);

      const closed = useClosedPanes.getState().take("s1")!;
      const reopened = useWorkspaces.getState().reopenSession(closed, {});

      expect(useWorkspaces.getState().activeId).toBe(id);
      expect(layoutOf(id).activeSessionId).toBe(reopened);
      expect(reopened).not.toBe("s1");
      expect(layoutOf(id).root).toMatchObject({ direction: "vertical", children: [{}, { session: { sessionId: "s2" } }] });
      const { session } = findLeaf(layoutOf(id).root, reopened!)!;
      expect(session).toMatchObject({
        kind: "agent", name: "api tests", agentId: "codex", flagged: true, muted: true,
        launchOptions: { model: "gpt" }, handoffNote: "note", scrollbackId: "sb1",
      });
      expect(session.initialPrompt).toBeUndefined();
      expect(useWorkspaces.getState().workspaces.find((w) => w.id === id)?.sessionCount).toBe(2);
    });

    it("keeps a finished agent to review through a close and a reopen", () => {
      const id = seedActiveWorkspace();
      const leaf = makeLeaf({ sessionId: "s1", kind: "agent", status: "working", scrollbackId: "sb1" });
      useWorkspaces.setState({ layouts: { [id]: { root: leaf, activeSessionId: "s1" } } });
      useWorkspaces.getState().applySessionEvent(id, "s1", "submitted");
      useWorkspaces.getState().applySessionEvent(id, "s1", "done");
      const { finishedAt } = findLeaf(layoutOf(id).root, "s1")!.session;
      expect(finishedAt).toBeDefined();

      useWorkspaces.getState().closeSession(id, "s1");
      const reopened = useWorkspaces.getState().reopenSession(useClosedPanes.getState().panes[0], {});
      expect(findLeaf(layoutOf(id).root, reopened!)!.session.finishedAt).toBe(finishedAt);
    });

    it("reopenSession splits the active pane when its old place is gone", () => {
      const id = seedActiveWorkspace();
      closeNewAgent(id);
      useWorkspaces.getState().addTerminalSession(id);
      const active = layoutOf(id).activeSessionId;
      const closed = useClosedPanes.getState().take(closedPanes()[0].id)!;
      const reopened = useWorkspaces.getState().reopenSession(closed, {});
      expect(layoutOf(id).root).toMatchObject({ type: "split", direction: "horizontal" });
      expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([active, reopened]);
    });

    it("reopenSession does nothing for a deleted workspace", () => {
      const id = seedActiveWorkspace();
      const { sessionId } = closeNewAgent(id);
      const closed = useClosedPanes.getState().take(sessionId)!;
      useWorkspaces.getState().remove(id);
      expect(useWorkspaces.getState().reopenSession(closed, {})).toBeUndefined();
      expect(layoutOf(id)).toBeUndefined();
    });

    it("load prunes the scrollback files that no saved pane names", async () => {
      const ws = makeWs();
      const leaf = (scrollbackId: string) => ({ type: "leaf", kind: "terminal", scrollbackId });
      seedStore({
        workspaces: [ws],
        "saved-sessions": {
          [ws.id]: { root: { type: "split", direction: "horizontal", sizes: [0.5, 0.5], children: [leaf("a"), leaf("b")] } },
        },
      });
      await useWorkspaces.getState().load();
      expect(mockInvoke).toHaveBeenCalledWith("scrollback_prune", { keep: ["a", "b"] });
    });

    it.each([
      ["cannot be read", () => Promise.reject(new Error("disk broke"))],
      ["is empty", () => Promise.resolve(null)],
    ])("load prunes nothing when the saved list %s", async (_, readSaved) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      mockGet.mockImplementation((key: string) =>
        key === "saved-sessions" ? readSaved() : Promise.resolve(key === "workspaces" ? [makeWs()] : null),
      );
      await useWorkspaces.getState().load();
      expect(mockInvoke).not.toHaveBeenCalledWith("scrollback_prune", expect.anything());
    });

    it("dismisses the toasts of the panes that leave the list", () => {
      const id = seedActiveWorkspace();
      const { sessionId: oldest } = closeNewAgent(id);
      mockToast.dismiss.mockClear();
      for (let i = 0; i < 10; i++) closeNewAgent(id);
      expect(closedPanes()).toHaveLength(10);
      expect(mockToast.dismiss).toHaveBeenCalledExactlyOnceWith(closedPaneToastId(oldest));
      useWorkspaces.getState().remove(id);
      expect(closedPanes()).toEqual([]);
      expect(mockToast.dismiss).toHaveBeenCalledTimes(11);
    });
  });

  it("closeSession tears down the Rust PTY and status watcher for a session whose workspace isn't the active one, without any pane ever mounting (#455)", () => {
    const inactive = makeWs({ id: "ws-inactive" });
    const active = makeWs({ id: "ws-active" });
    const leaf = makeLeaf({ sessionId: "s-1", kind: "agent", status: "idle" } as Session);
    useWorkspaces.setState({
      workspaces: [inactive, active],
      activeId: "ws-active",
      layouts: {
        "ws-inactive": { root: leaf, activeSessionId: "s-1" },
        "ws-active": { root: null, activeSessionId: "" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    const ptyId = ptyIdFor(leaf.session);
    mockInvoke.mockClear();
    const stopTracking = vi.spyOn(backgroundShellDetector, "stopTracking");
    const stopRemoteTracking = vi.spyOn(remoteBackgroundShellDetector, "stopTracking");
    const clearPendingState = vi.spyOn(statusEventCorrelation, "clearPendingState");

    useWorkspaces.getState().closeSession("ws-inactive", "s-1");

    expect(mockInvoke).toHaveBeenCalledWith("pty_kill", { id: ptyId });
    expect(mockInvoke).toHaveBeenCalledWith("status_watch_stop", { id: ptyId });
    expect(mockInvoke).toHaveBeenCalledWith("status_watch_remote_stop", { id: ptyId });
    expect(stopTracking).toHaveBeenCalledWith(ptyId);
    expect(stopRemoteTracking).toHaveBeenCalledWith(ptyId);
    expect(clearPendingState).toHaveBeenCalledWith(ptyId);
    stopTracking.mockRestore();
    stopRemoteTracking.mockRestore();
    clearPendingState.mockRestore();
  });

  it("closeSession is a no-op for teardown when the session isn't found in the layout", () => {
    const id = seedActiveWorkspace();
    mockInvoke.mockClear();

    expect(() => useWorkspaces.getState().closeSession(id, "ghost-session")).not.toThrow();

    expect(mockInvoke).not.toHaveBeenCalledWith("pty_kill", expect.anything());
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

  it("addSession splits agent panes horizontally (side-by-side, not stacked)", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const root = layoutOf(id).root as SplitNode;
    expect(root.type).toBe("split");
    expect(root.direction).toBe("horizontal");
  });

  it("addTerminalSession splits terminal panes horizontally", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addTerminalSession(id);
    useWorkspaces.getState().addTerminalSession(id);
    const root = layoutOf(id).root as SplitNode;
    expect(root.type).toBe("split");
    expect(root.direction).toBe("horizontal");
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

  it("focusSession clears the focused pane's unread flag (the counterpart to applySessionEvent's per-pane gate)", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const [background, focused] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent(id, background, "blocked");
    expect(findLeaf(layoutOf(id).root, background)?.session.unread).toBe(true);

    useWorkspaces.getState().focusSession(id, background);

    expect(findLeaf(layoutOf(id).root, background)?.session.unread).toBe(false);
    expect(findLeaf(layoutOf(id).root, focused)?.session.unread).toBeFalsy();
  });

  it("focusSession is a no-op (same root reference) when the focused pane is already read", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const rootBefore = layoutOf(id).root;

    useWorkspaces.getState().focusSession(id, sid);

    expect(layoutOf(id).root).toBe(rootBefore);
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

    it("focusing a terminal-kind pane updates the tracker", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      useWorkspaces.getState().addTerminalSession(id);
      const [agent] = leavesOf(id).map((l) => l.session.sessionId);

      useWorkspaces.getState().focusSession(id, agent);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBe(ptyIdFor({ sessionId: agent }));
    });

    it("focusing a non-terminal-kind pane (file) does not update the tracker", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const agent = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      const file = leavesOf(id).find((l) => l.session.kind === "file")!.session.sessionId;

      useWorkspaces.getState().focusSession(id, file);
      expect(layoutOf(id).activeSessionId).toBe(file);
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
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" }); // file, becomes active
      const file = leavesOf(id).find((l) => l.session.kind === "file")!.session.sessionId;
      expect(layoutOf(id).activeSessionId).toBe(file);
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

      await useWorkspaces.getState().remove(id);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();
      expect(Object.prototype.hasOwnProperty.call(useWorkspaces.getState().lastFocusedTerminalPane, id)).toBe(false);
    });

    it("removing a workspace clears a detected-but-never-opened preview entry", async () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().setDetectedPreviewUrl(id, "http://localhost:5173");
      expect(useWorkspaces.getState().previewDetections[id]).toBe("http://localhost:5173");

      await useWorkspaces.getState().remove(id);
      expect(Object.prototype.hasOwnProperty.call(useWorkspaces.getState().previewDetections, id)).toBe(false);
    });

    it("removing a workspace clears its preview url entry", async () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().setDetectedPreviewUrl(id, "http://localhost:5173");
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      expect(useWorkspaces.getState().previewUrls[id]).toBe("http://localhost:5173");

      await useWorkspaces.getState().remove(id);
      expect(Object.prototype.hasOwnProperty.call(useWorkspaces.getState().previewUrls, id)).toBe(false);
    });

    it("removing a workspace clears its recent-files entry", async () => {
      const id = seedActiveWorkspace();
      useRecentFiles.getState().add(id, { name: "foo.ts", path: "/project/foo.ts" });
      expect(useRecentFiles.getState().files[id]).toHaveLength(1);

      await useWorkspaces.getState().remove(id);
      expect(Object.prototype.hasOwnProperty.call(useRecentFiles.getState().files, id)).toBe(false);
    });

    it("removing a workspace clears its diff reviews", async () => {
      const id = seedActiveWorkspace();
      useDiffReviews.getState().update(id, "/project:", () => ({ notes: "Check this." }));

      await useWorkspaces.getState().remove(id);
      expect(useDiffReviews.getState().reviews).not.toHaveProperty(id);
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

    it("open does not seed the tracker when the active session is non-terminal-kind (file)", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openFile(id, { name: "App.tsx", path: "/repo/src/App.tsx" });
      const file = leavesOf(id).find((l) => l.session.kind === "file")!.session.sessionId;
      expect(layoutOf(id).activeSessionId).toBe(file);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();

      useWorkspaces.getState().open(id);
      expect(useWorkspaces.getState().lastFocusedTerminalPane[id]).toBeUndefined();
    });
  });

  describe("useAgentTarget selector", () => {
    it("returns undefined for a workspace with no agent pane", () => {
      const { result } = renderHook(() => useAgentTarget("ws-none"));
      expect(result.current).toBeUndefined();
    });

    it("names the agent pane, even when a shell was focused last", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const sid = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().renameSession(id, sid, "build");
      useWorkspaces.getState().addTerminalSession(id);
      const { result } = renderHook(() => useAgentTarget(id));
      expect(result.current).toMatchObject({ sessionId: sid, label: "build" });
    });

    it("keeps its identity when an unrelated session field changes", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const { result } = renderHook(() => useAgentTarget(id));
      const first = result.current;
      act(() => useWorkspaces.getState().applySessionEvent(id, leavesOf(id)[0].session.sessionId, "blocked"));
      expect(result.current).toBe(first);
    });
  });

  it("applySessionEvent updates a leaf's status in place", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    expect(sessionStatusOf(id, sid)).toBe("exited");
  });

  it("applySessionEvent('exited') clears a still-latched backgroundActivity", () => {
    // A real PTY exit (globalExitListener.ts / WorkspacePaneLayer.tsx) calls
    // this directly, bypassing statusEventCorrelation.ts's own turn-boundary
    // reset — this is the actual path that must clear a `workflow` badge
    // left on by a denied/interrupted Workflow call, or a crashed session.
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "workflow", true);
    expect(leavesOf(id)[0].session.backgroundActivity).toEqual(["workflow"]);
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    expect(leavesOf(id)[0].session.backgroundActivity).toBeUndefined();
  });

  it("applySessionEvent for a non-exited event leaves backgroundActivity untouched", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "workflow", true);
    useWorkspaces.getState().applySessionEvent(id, sid, "blocked");
    expect(leavesOf(id)[0].session.backgroundActivity).toEqual(["workflow"]);
  });

  it("applySessionEvent('exited') clears a still-latched scheduled flag", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionScheduled(id, sid, true);
    expect(leavesOf(id)[0].session.scheduled).toBe(true);
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    expect(leavesOf(id)[0].session.scheduled).toBeUndefined();
  });

  it("applySessionEvent for a non-exited event leaves scheduled untouched", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionScheduled(id, sid, true);
    useWorkspaces.getState().applySessionEvent(id, sid, "blocked");
    expect(leavesOf(id)[0].session.scheduled).toBe(true);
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

  it("resetSession clears shellReady so the starting indicator shows again for the new epoch", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().markShellReady(id, sid);
    expect(leavesOf(id)[0].session.shellReady).toBe(true);

    useWorkspaces.getState().resetSession(id, sid);

    expect(leavesOf(id)[0].session.shellReady).toBe(false);
  });

  it("markShellReady is a no-op for an unknown workspace", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().markShellReady("no-such-workspace", sid);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  describe("finished work to review", () => {
    const event = (id: string, sid: string, e: SessionEvent) => useWorkspaces.getState().applySessionEvent(id, sid, e);
    const finishedAt = (id: string) => leavesOf(id)[0].session.finishedAt;
    const savedFinishedAt = (id: string) => lastSavedSessions()?.[id].root.finishedAt;

    function agent({ finished = false, prompt }: { finished?: boolean; prompt?: string } = {}) {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id, undefined, prompt);
      const sid = leavesOf(id)[0].session.sessionId;
      if (finished) {
        event(id, sid, "submitted");
        event(id, sid, "done");
      }
      return { id, sid };
    }

    function restored() {
      const ws = makeWs({ id: "ws-1" });
      const root = { type: "leaf" as const, kind: "agent" as const, scrollbackId: "sb", finishedAt: 42 };
      useWorkspaces.setState({
        workspaces: [ws],
        layouts: { "ws-1": { root: null, activeSessionId: "" } },
        restorable: { "ws-1": { root, activeIndex: 0 } },
      });
      return () => {
        useWorkspaces.getState().open("ws-1");
        return { id: "ws-1", sid: leavesOf("ws-1")[0].session.sessionId };
      };
    }

    it("records and saves the end of a turn, and keeps it when the pane is focused or exits", () => {
      const { id, sid } = agent({ finished: true });
      expect(finishedAt(id)).toEqual(expect.any(Number));
      expect(savedFinishedAt(id)).toBe(finishedAt(id));
      event(id, sid, "focused");
      expect(sessionStatusOf(id, sid)).toBe("idle");
      expect(finishedAt(id)).toEqual(expect.any(Number));
      event(id, sid, "exited");
      event(id, sid, "submitted");
      expect(finishedAt(id)).toEqual(expect.any(Number));
    });

    it("records the end of a turn that the launch prompt started", () => {
      const { id, sid } = agent({ prompt: "Fix it" });
      event(id, sid, "done");
      expect(finishedAt(id)).toEqual(expect.any(Number));
    });

    it("does not record an agent that starts and waits", () => {
      const { id, sid } = agent();
      event(id, sid, "started");
      event(id, sid, "done");
      expect(sessionStatusOf(id, sid)).toBe("done");
      expect(finishedAt(id)).toBeUndefined();
    });

    it("does not record a terminal", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addTerminalSession(id);
      const sid = leavesOf(id)[0].session.sessionId;
      event(id, sid, "submitted");
      event(id, sid, "done");
      expect(finishedAt(id)).toBeUndefined();
    });

    it.each(["submitted", "started"] as const)("clears and saves on %s", (e) => {
      const { id, sid } = agent({ finished: true });
      event(id, sid, e);
      expect(finishedAt(id)).toBeUndefined();
      expect(savedFinishedAt(id)).toBeUndefined();
    });

    it("clears on a reset", () => {
      const { id, sid } = agent({ finished: true });
      useWorkspaces.getState().resetSession(id, sid);
      expect(finishedAt(id)).toBeUndefined();
      expect(leavesOf(id)[0].session.turnStarted).toBeUndefined();
    });

    it("waits for a background shell, also one that is seen after the turn", () => {
      const { id, sid } = agent({ finished: true });
      const shell = (present: boolean) =>
        useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", present);
      shell(true);
      expect(finishedAt(id)).toBeUndefined();
      expect(savedFinishedAt(id)).toBeUndefined();
      shell(false);
      expect(finishedAt(id)).toEqual(expect.any(Number));
      expect(savedFinishedAt(id)).toBe(finishedAt(id));
    });

    it("keeps the entry of a restored agent through every event of its launch", () => {
      const { id, sid } = restored()();
      const shell = (present: boolean) =>
        useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", present);
      for (const e of ["done", "started", "done", "focused"] as const) event(id, sid, e);
      shell(true);
      shell(false);
      expect(finishedAt(id)).toBe(42);
      event(id, sid, "submitted");
      expect(finishedAt(id)).toBeUndefined();
    });

    it("keeps the entry of a restored agent when Enter answers a prompt of its launch", () => {
      const { id, sid } = restored()();
      for (const e of ["blocked", "submitted"] as const) event(id, sid, e);
      expect(sessionStatusOf(id, sid)).toBe("working");
      event(id, sid, "done");
      expect(finishedAt(id)).toBe(42);
      event(id, sid, "submitted");
      expect(finishedAt(id)).toBeUndefined();
    });

    it("counts the first message after a launch prompt that went away without Enter", () => {
      const { id, sid } = agent();
      for (const e of ["blocked", "done"] as const) event(id, sid, e);
      expect(sessionStatusOf(id, sid)).toBe("idle");
      for (const e of ["submitted", "started", "done"] as const) event(id, sid, e);
      expect(finishedAt(id)).toEqual(expect.any(Number));
    });

    it("clears the entry of a restored agent on the first message after such a prompt", () => {
      const { id, sid } = restored()();
      for (const e of ["blocked", "done"] as const) event(id, sid, e);
      expect(finishedAt(id)).toBe(42);
      event(id, sid, "submitted");
      expect(finishedAt(id)).toBeUndefined();
    });

    it("clears when Enter answers a prompt after a turn", () => {
      const { id, sid } = agent({ finished: true });
      for (const e of ["blocked", "submitted"] as const) event(id, sid, e);
      expect(finishedAt(id)).toBeUndefined();
    });

    it("clears an entry in an open workspace", () => {
      const { id } = agent({ finished: true });
      const scrollbackId = leavesOf(id)[0].session.scrollbackId!;
      useWorkspaces.getState().clearFinished([{ workspaceId: id, scrollbackId }]);
      expect(finishedAt(id)).toBeUndefined();
      expect(savedFinishedAt(id)).toBeUndefined();
    });

    it("clears an entry in a workspace that was not opened yet, without opening it", () => {
      const open = restored();
      useWorkspaces.getState().clearFinished([{ workspaceId: "ws-1", scrollbackId: "sb" }]);
      expect(savedFinishedAt("ws-1")).toBeUndefined();
      expect(layoutOf("ws-1").root).toBeNull();
      open();
      expect(finishedAt("ws-1")).toBeUndefined();
    });
  });

  describe("a background shell holds an agent session's done", () => {
    function startedSession() {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const sid = leavesOf(id)[0].session.sessionId;
      useWorkspaces.getState().applySessionEvent(id, sid, "started");
      return { id, sid };
    }
    const shell = (id: string, sid: string, present: boolean) =>
      useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", present);
    const event = (id: string, sid: string, e: SessionEvent) => useWorkspaces.getState().applySessionEvent(id, sid, e);

    it("keeps working on done while a shell runs, then reports done when the shell exits", () => {
      const { id, sid } = startedSession();
      shell(id, sid, true);
      event(id, sid, "done");
      expect(sessionStatusOf(id, sid)).toBe("working");
      expect(leavesOf(id)[0].session.unread).toBeFalsy();
      shell(id, sid, false);
      expect(sessionStatusOf(id, sid)).toBe("done");
      expect(leavesOf(id)[0].session.doneHeldByShell).toBeUndefined();
    });

    it.each(["done", "idle"] as const)("turns a %s session back to working when a shell appears", (status) => {
      const { id, sid } = startedSession();
      event(id, sid, "done");
      if (status === "idle") event(id, sid, "focused");
      expect(sessionStatusOf(id, sid)).toBe(status);
      shell(id, sid, true);
      expect(sessionStatusOf(id, sid)).toBe("working");
      shell(id, sid, false);
      expect(sessionStatusOf(id, sid)).toBe("done");
    });

    it("leaves a running turn alone when its shell exits first", () => {
      const { id, sid } = startedSession();
      shell(id, sid, true);
      shell(id, sid, false);
      expect(sessionStatusOf(id, sid)).toBe("working");
    });

    it("drops the hold on a new turn, so the shell exiting mid-turn reports nothing", () => {
      const { id, sid } = startedSession();
      shell(id, sid, true);
      event(id, sid, "done");
      event(id, sid, "started");
      shell(id, sid, false);
      expect(sessionStatusOf(id, sid)).toBe("working");
    });

    it("keeps the hold when the pane is focused", () => {
      const { id, sid } = startedSession();
      shell(id, sid, true);
      event(id, sid, "done");
      event(id, sid, "focused");
      expect(sessionStatusOf(id, sid)).toBe("working");
      shell(id, sid, false);
      expect(sessionStatusOf(id, sid)).toBe("done");
    });

    it("lets a permission prompt through and does not report done when the shell exits", () => {
      const { id, sid } = startedSession();
      shell(id, sid, true);
      event(id, sid, "done");
      event(id, sid, "blocked");
      expect(sessionStatusOf(id, sid)).toBe("blocked");
      shell(id, sid, false);
      expect(sessionStatusOf(id, sid)).toBe("blocked");
    });

    it("clears the hold when the process exits", () => {
      const { id, sid } = startedSession();
      shell(id, sid, true);
      event(id, sid, "done");
      event(id, sid, "exited");
      expect(sessionStatusOf(id, sid)).toBe("exited");
      expect(leavesOf(id)[0].session.doneHeldByShell).toBeUndefined();
    });

    it("does not hold done for other background sources", () => {
      const { id, sid } = startedSession();
      useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "workflow", true);
      event(id, sid, "done");
      expect(sessionStatusOf(id, sid)).toBe("done");
    });
  });

  it("setSessionBackgroundActivity adds a source to a leaf's backgroundActivity", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", true);
    expect(leavesOf(id)[0].session.backgroundActivity).toEqual(["shell"]);
  });

  it("setSessionBackgroundActivity accumulates distinct sources", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", true);
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "subagent", true);
    expect(leavesOf(id)[0].session.backgroundActivity).toEqual(["shell", "subagent"]);
  });

  it("setSessionBackgroundActivity removes a source", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", true);
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", false);
    expect(leavesOf(id)[0].session.backgroundActivity).toEqual([]);
  });

  it("setSessionBackgroundActivity is a no-op layouts update when adding an already-present source", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", true);
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", true);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  it("setSessionBackgroundActivity is a no-op layouts update when removing an absent source", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "shell", false);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  it("setSessionBackgroundActivity is a no-op for an unknown workspace", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().setSessionBackgroundActivity("no-such-workspace", sid, "shell", true);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  it("setSessionScheduled sets a leaf's scheduled flag", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionScheduled(id, sid, true);
    expect(leavesOf(id)[0].session.scheduled).toBe(true);
  });

  it("setSessionScheduled clears the flag back to undefined, not false", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionScheduled(id, sid, true);
    useWorkspaces.getState().setSessionScheduled(id, sid, false);
    expect(leavesOf(id)[0].session.scheduled).toBeUndefined();
  });

  it("setSessionScheduled is a no-op layouts update when the value doesn't change", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().setSessionScheduled(id, sid, false);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  it("setSessionScheduled is a no-op for an unknown workspace", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const before = useWorkspaces.getState().layouts;
    useWorkspaces.getState().setSessionScheduled("no-such-workspace", sid, true);
    expect(useWorkspaces.getState().layouts).toBe(before);
  });

  describe("setSessionAttention", () => {
    const prompt: SessionAttention = {
      id: "prompt-1",
      tool: "Bash",
      command: "ls",
      options: ["Yes", "No"],
      summary: "Claude wants to run a Bash command",
      detail: "Do you want to proceed?",
      complete: true,
      stale: false,
      capturedAt: 1,
    };

    function seedPrompt() {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      const sid = leavesOf(id)[0].session.sessionId;
      const set = (attention: SessionAttention | undefined) =>
        useWorkspaces.getState().setSessionAttention(id, sid, attention);
      set(prompt);
      return { set, stored: () => leavesOf(id)[0].session.attention };
    }

    it.each<Partial<SessionAttention>>([
      { id: "prompt-2" },
      { complete: false },
      { stale: true },
      { tool: "Read" },
      { command: "pwd" },
      { summary: "Claude needs you" },
      { detail: "Would you like to proceed?" },
      { options: ["Yes", "No", "Never"] },
      { options: ["Yes", "Never"] },
    ])("replaces a prompt that differs only by %o", (change) => {
      const { set, stored } = seedPrompt();
      const next = { ...prompt, ...change };
      set(next);
      expect(stored()).toBe(next);
    });

    it("does not update the store for an identical prompt", () => {
      const { set, stored } = seedPrompt();
      const before = useWorkspaces.getState().layouts;
      set({ ...prompt, options: [...prompt.options] });
      expect(useWorkspaces.getState().layouts).toBe(before);
      expect(stored()).toBe(prompt);
    });

    it("clears the prompt", () => {
      const { set, stored } = seedPrompt();
      set(undefined);
      expect(stored()).toBeUndefined();
    });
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

  it("applySessionEvent no-ops a repeated same-status trigger that would only re-light unread (see the repeated-blocked-trigger regression test above)", () => {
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

    // The session is already "done" — reduceStatus returns "done" again
    // unchanged, so this isn't a transition and must stay a true no-op:
    // re-lighting `unread` here with no corresponding bell event is exactly
    // the divergence the fix above closes.
    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "done");

    expect(useWorkspaces.getState()).toBe(stateBefore);
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.status).toBe("done");
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBeFalsy();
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

  describe("chat sessions", () => {
    afterEach(() => useSettings.setState({ chatSessions: false, defaultLaunchOptions: {} }));

    const addChat = (over = {}) => {
      useSettings.setState({ chatSessions: true, defaultLaunchOptions: { chat: true }, ...over });
      const id = seedActiveWorkspace();
      useWorkspaces.getState().addSession(id);
      return { id, session: leavesOf(id)[0].session };
    };

    it("launches as a chat that waits for a message", () => {
      expect(addChat().session).toMatchObject({ status: "idle", launchOptions: { chat: true } });
    });

    it("launches as a chat on a remote host too", () => {
      useSettings.setState({ chatSessions: true, defaultLaunchOptions: { chat: true } });
      const id = seedActiveWorkspace();
      useWorkspaces.setState((s) => ({ workspaces: s.workspaces.map((w) => ({ ...w, remoteHost: "prod" })) }));
      useWorkspaces.getState().addSession(id);
      expect(leavesOf(id)[0].session.launchOptions?.chat).toBe(true);
    });

    it("launches OpenCode as a chat on this machine, and as a terminal on a host", () => {
      useSettings.setState({ chatSessions: true, defaultLaunchOptions: { chat: true } });
      const id = seedActiveWorkspace();
      const launch = (remoteHost?: string) => {
        useWorkspaces.setState((s) => ({ workspaces: s.workspaces.map((w) => ({ ...w, agentId: "opencode" as const, remoteHost })) }));
        useWorkspaces.getState().addSession(id);
        return leavesOf(id).find((l) => l.session.sessionId === useWorkspaces.getState().layouts[id].activeSessionId)!.session;
      };
      expect(launch().launchOptions?.chat).toBe(true);
      expect(launch("prod").launchOptions?.chat).toBeUndefined();
    });

    it("launches as a terminal while the setting is off", () => {
      const { session } = addChat({ chatSessions: false });
      expect(session.launchOptions?.chat).toBeUndefined();
      expect(session.status).toBe("working");
    });

    it("keepLaunchOption keeps the model and effort for the next start", () => {
      const { id, session } = addChat();
      useWorkspaces.getState().keepLaunchOption(id, session.sessionId, { effort: "max" });
      useWorkspaces.getState().keepLaunchOption(id, session.sessionId, { model: "haiku" });
      expect(leavesOf(id)[0].session.launchOptions).toMatchObject({ chat: true, model: "haiku", effort: "max" });
    });

    it("adoptConversation resumes the new conversation at the next start", () => {
      const { id, session } = addChat();
      useWorkspaces.getState().adoptConversation(id, session.sessionId, "c-2");
      expect(leavesOf(id)[0].session).toMatchObject({ claudeSessionId: "c-2", claudeSessionStarted: true });
    });

    it("relaunchSession moves the same conversation between chat and terminal", () => {
      const { id, session } = addChat();
      useWorkspaces.getState().applySessionEvent(id, session.sessionId, "exited", 1);
      useWorkspaces.getState().relaunchSession(id, session.sessionId, false);
      const terminal = leavesOf(id)[0].session;
      expect(terminal).toMatchObject({ epoch: 1, status: "working", claudeSessionId: session.claudeSessionId });
      expect(terminal.launchOptions?.chat).toBeUndefined();
      expect(terminal.exitCode).toBeUndefined();
      useWorkspaces.getState().relaunchSession(id, session.sessionId, true);
      expect(leavesOf(id)[0].session).toMatchObject({ epoch: 2, status: "idle", launchOptions: { chat: true } });
    });
  });

  it("applySessionEvent records the exit code on an exited event", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited", 3);
    expect(findLeaf(layoutOf(id).root, sid)?.session.exitCode).toBe(3);
  });

  it("applySessionEvent keeps a recorded exit code when a code-less exited event follows", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited", 0);
    const stateBefore = useWorkspaces.getState();
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    expect(useWorkspaces.getState()).toBe(stateBefore);
    expect(findLeaf(layoutOf(id).root, sid)?.session.exitCode).toBe(0);
  });

  it("applySessionEvent fills in the exit code when the PTY exit arrives after a code-less exited event", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    useWorkspaces.getState().applySessionEvent(id, sid, "exited", 1);
    expect(findLeaf(layoutOf(id).root, sid)?.session.exitCode).toBe(1);
  });

  it("applySessionEvent clears the exit code on a non-reset transition out of exited", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited", 1);
    useWorkspaces.getState().applySessionEvent(id, sid, "started");
    const session = findLeaf(layoutOf(id).root, sid)?.session;
    expect(session?.status).toBe("working");
    expect(session?.exitCode).toBeUndefined();
  });

  it("resetSession clears the recorded exit code", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited", 1);
    useWorkspaces.getState().resetSession(id, sid);
    expect(findLeaf(layoutOf(id).root, sid)?.session.exitCode).toBeUndefined();
  });

  it("resetSession tears down the pre-reset Rust PTY and status watcher for a session whose workspace isn't the active one, without any pane ever mounting (#455)", () => {
    const inactive = makeWs({ id: "ws-inactive" });
    const active = makeWs({ id: "ws-active" });
    const leaf = makeLeaf({ sessionId: "s-1", kind: "agent", status: "working" } as Session);
    useWorkspaces.setState({
      workspaces: [inactive, active],
      activeId: "ws-active",
      layouts: {
        "ws-inactive": { root: leaf, activeSessionId: "s-1" },
        "ws-active": { root: null, activeSessionId: "" },
      },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    const preResetPtyId = ptyIdFor(leaf.session);
    mockInvoke.mockClear();
    const stopTracking = vi.spyOn(backgroundShellDetector, "stopTracking");
    const stopRemoteTracking = vi.spyOn(remoteBackgroundShellDetector, "stopTracking");
    const clearPendingState = vi.spyOn(statusEventCorrelation, "clearPendingState");

    useWorkspaces.getState().resetSession("ws-inactive", "s-1");

    expect(mockInvoke).toHaveBeenCalledWith("pty_kill", { id: preResetPtyId });
    expect(mockInvoke).toHaveBeenCalledWith("status_watch_stop", { id: preResetPtyId });
    expect(mockInvoke).toHaveBeenCalledWith("status_watch_remote_stop", { id: preResetPtyId });
    expect(stopTracking).toHaveBeenCalledWith(preResetPtyId);
    expect(stopRemoteTracking).toHaveBeenCalledWith(preResetPtyId);
    expect(clearPendingState).toHaveBeenCalledWith(preResetPtyId);
    stopTracking.mockRestore();
    stopRemoteTracking.mockRestore();
    clearPendingState.mockRestore();
  });

  it("resetSession is a no-op for teardown when the session isn't found in the layout", () => {
    const id = seedActiveWorkspace();
    mockInvoke.mockClear();

    expect(() => useWorkspaces.getState().resetSession(id, "ghost-session")).not.toThrow();

    expect(mockInvoke).not.toHaveBeenCalledWith("pty_kill", expect.anything());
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

  it("resetSession clears a latched backgroundActivity and scheduled flag for the fresh epoch", () => {
    // The pre-reset pty (and anything tracked under it — background-shell
    // detection, an armed schedule) is gone; a stale source must not survive
    // onto the fresh epoch's session.
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().setSessionBackgroundActivity(id, sid, "workflow", true);
    useWorkspaces.getState().setSessionScheduled(id, sid, true);
    useWorkspaces.getState().resetSession(id, sid);
    const session = findLeaf(layoutOf(id).root, sid)?.session;
    expect(session?.backgroundActivity).toBeUndefined();
    expect(session?.scheduled).toBeUndefined();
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

  it("a repeated same-status trigger does NOT re-light unread once it's been cleared (no corresponding transition for the bell to see)", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "blocked");
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.status).toBe("blocked");
    useWorkspaces.getState().clearSessionUnread("ws-bg", sid);
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBe(false);

    // A second "blocked" event (e.g. a second Claude Code permission prompt)
    // while the session never left "blocked" — reduceStatus returns "blocked"
    // again, so this is not a status transition.
    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "blocked");

    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBe(false);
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

  it("applySessionEvent DOES set unread for the focused pane when the OS window is unfocused (#405)", () => {
    const ws = makeWs({ id: "ws-active" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-active",
      layouts: { "ws-active": { root: null, activeSessionId: "" } },
      loaded: true,
      windowFocused: false,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-active");
    const sid = leavesOf("ws-active")[0].session.sessionId;

    useWorkspaces.getState().applySessionEvent("ws-active", sid, "done");

    // Matches shouldNotify's own suppression rule (lib/notifications.ts),
    // which also requires windowFocused before treating this pane as "the
    // one being looked at" — previously this store's gate ignored window
    // focus entirely, so a transition here never lit the dot/badge even
    // though a system notification fired for it.
    expect(findLeaf(layoutOf("ws-active").root, sid)?.session.unread).toBe(true);
  });

  it("applySessionEvent restores the not-set-unread behavior once the window regains focus", () => {
    const ws = makeWs({ id: "ws-active" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-active",
      layouts: { "ws-active": { root: null, activeSessionId: "" } },
      loaded: true,
      windowFocused: false,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-active");
    const sid = leavesOf("ws-active")[0].session.sessionId;

    useWorkspaces.getState().setWindowFocused(true);
    useWorkspaces.getState().applySessionEvent("ws-active", sid, "done");

    expect(findLeaf(layoutOf("ws-active").root, sid)?.session.unread).toBeFalsy();
  });

  it("applySessionEvent DOES set unread for a background pane in the active workspace (not the focused one)", () => {
    const ws = makeWs({ id: "ws-active" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-active",
      layouts: { "ws-active": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-active");
    useWorkspaces.getState().addSession("ws-active");
    const [backgroundSid, focusedSid] = leavesOf("ws-active").map((l) => l.session.sessionId);
    expect(layoutOf("ws-active").activeSessionId).toBe(focusedSid);

    useWorkspaces.getState().applySessionEvent("ws-active", backgroundSid, "blocked");

    expect(findLeaf(layoutOf("ws-active").root, backgroundSid)?.session.unread).toBe(true);
  });

  it("applySessionEvent does NOT set unread for a non-notable status in a non-active workspace", () => {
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

  it.each(["blocked", "exited"] as const)(
    "applySessionEvent sets unread=true when session goes %s in a non-active workspace",
    (event) => {
      const ws = makeWs({ id: "ws-bg" });
      useWorkspaces.setState({
        workspaces: [ws],
        activeId: "ws-other",
        layouts: { "ws-bg": { root: null, activeSessionId: "" } },
        loaded: true,
      } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
      useWorkspaces.getState().addSession("ws-bg");
      const sid = leavesOf("ws-bg")[0].session.sessionId;

      useWorkspaces.getState().applySessionEvent("ws-bg", sid, event);

      expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBe(true);
    },
  );

  it("applySessionEvent does NOT set unread for a transition in a muted workspace (mute is a full-silence gate for the bell too)", () => {
    const ws = makeWs({ id: "ws-bg", muted: true });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;

    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "blocked");

    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.status).toBe("blocked");
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBeFalsy();
  });

  it("applySessionEvent does NOT set unread for a transition on a muted session", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;
    useWorkspaces.getState().muteSession("ws-bg", sid, true);

    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "blocked");

    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.status).toBe("blocked");
    expect(findLeaf(layoutOf("ws-bg").root, sid)?.session.unread).toBeFalsy();
  });

  it("clearSessionsUnread clears multiple sessions across different workspaces in one batch", () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({
      workspaces: [ws1, ws2],
      activeId: "ws-other",
      layouts: {
        "ws-1": { root: null, activeSessionId: "" },
        "ws-2": { root: null, activeSessionId: "" },
      },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-2");
    const sid1 = leavesOf("ws-1")[0].session.sessionId;
    const sid2 = leavesOf("ws-2")[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent("ws-1", sid1, "done");
    useWorkspaces.getState().applySessionEvent("ws-2", sid2, "done");

    useWorkspaces.getState().clearSessionsUnread([
      { workspaceId: "ws-1", sessionId: sid1 },
      { workspaceId: "ws-2", sessionId: sid2 },
    ]);

    expect(findLeaf(layoutOf("ws-1").root, sid1)?.session.unread).toBe(false);
    expect(findLeaf(layoutOf("ws-2").root, sid2)?.session.unread).toBe(false);
  });

  it("clearSessionsUnread is a no-op (returns the same state) when nothing is unread", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const rootBefore = layoutOf(id).root;
    mockSet.mockClear();

    useWorkspaces.getState().clearSessionsUnread([{ workspaceId: id, sessionId: sid }]);

    expect(layoutOf(id).root).toBe(rootBefore);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("clearSessionsUnread skips a pair naming an unknown workspace or an empty layout", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId; // background pane — the second add left it unfocused
    useWorkspaces.getState().applySessionEvent(id, sid, "blocked");
    expect(findLeaf(layoutOf(id).root, sid)?.session.unread).toBe(true);

    useWorkspaces.setState({
      layouts: { ...useWorkspaces.getState().layouts, "empty-ws": { root: null, activeSessionId: "" } },
    });

    useWorkspaces.getState().clearSessionsUnread([
      { workspaceId: "nonexistent-ws", sessionId: "any-session" },
      { workspaceId: "empty-ws", sessionId: "any-session" },
      { workspaceId: id, sessionId: sid },
    ]);

    expect(useWorkspaces.getState().layouts["nonexistent-ws"]).toBeUndefined();
    expect(useWorkspaces.getState().layouts["empty-ws"].root).toBeNull();
    expect(findLeaf(layoutOf(id).root, sid)?.session.unread).toBe(false);
  });

  it("clearSessionUnread clears only the targeted session's unread flag", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    useWorkspaces.getState().addSession("ws-bg");
    const [sid1, sid2] = leavesOf("ws-bg").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-bg", sid1, "done");
    useWorkspaces.getState().applySessionEvent("ws-bg", sid2, "done");

    useWorkspaces.getState().clearSessionUnread("ws-bg", sid1);

    expect(findLeaf(layoutOf("ws-bg").root, sid1)?.session.unread).toBe(false);
    expect(findLeaf(layoutOf("ws-bg").root, sid2)?.session.unread).toBe(true);
  });

  it("clearSessionUnread is a no-op when the session is already read", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    const rootBefore = layoutOf(id).root;
    mockSet.mockClear();

    useWorkspaces.getState().clearSessionUnread(id, sid);

    expect(layoutOf(id).root).toBe(rootBefore);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("restoreSessionsUnread re-lights multiple sessions across different workspaces in one batch", () => {
    const ws1 = makeWs({ id: "ws-1" });
    const ws2 = makeWs({ id: "ws-2" });
    useWorkspaces.setState({
      workspaces: [ws1, ws2],
      activeId: "ws-other",
      layouts: {
        "ws-1": { root: null, activeSessionId: "" },
        "ws-2": { root: null, activeSessionId: "" },
      },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-2");
    const sid1 = leavesOf("ws-1")[0].session.sessionId;
    const sid2 = leavesOf("ws-2")[0].session.sessionId;

    useWorkspaces.getState().restoreSessionsUnread([
      { workspaceId: "ws-1", sessionId: sid1 },
      { workspaceId: "ws-2", sessionId: sid2 },
    ]);

    expect(findLeaf(layoutOf("ws-1").root, sid1)?.session.unread).toBe(true);
    expect(findLeaf(layoutOf("ws-2").root, sid2)?.session.unread).toBe(true);
  });

  it("restoreSessionsUnread is a no-op (returns the same state) when the session is already unread", () => {
    const ws = makeWs({ id: "ws-bg" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-other",
      layouts: { "ws-bg": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-bg");
    const sid = leavesOf("ws-bg")[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent("ws-bg", sid, "blocked");
    const rootBefore = layoutOf("ws-bg").root;
    mockSet.mockClear();

    useWorkspaces.getState().restoreSessionsUnread([{ workspaceId: "ws-bg", sessionId: sid }]);

    expect(layoutOf("ws-bg").root).toBe(rootBefore);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("restoreSessionsUnread skips a pair naming an unknown workspace or an empty layout", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    expect(findLeaf(layoutOf(id).root, sid)?.session.unread).toBeFalsy();

    useWorkspaces.setState({
      layouts: { ...useWorkspaces.getState().layouts, "empty-ws": { root: null, activeSessionId: "" } },
    });

    useWorkspaces.getState().restoreSessionsUnread([
      { workspaceId: "nonexistent-ws", sessionId: "any-session" },
      { workspaceId: "empty-ws", sessionId: "any-session" },
      { workspaceId: id, sessionId: sid },
    ]);

    expect(useWorkspaces.getState().layouts["nonexistent-ws"]).toBeUndefined();
    expect(useWorkspaces.getState().layouts["empty-ws"].root).toBeNull();
    expect(findLeaf(layoutOf(id).root, sid)?.session.unread).toBe(true);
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
    it("sets previewUrls[workspaceId] to the given url", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      expect(useWorkspaces.getState().previewUrls[id]).toBe("http://localhost:5173");
    });

    it("leaves the url unchanged when called with no url", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      useWorkspaces.getState().openPreviewPane(id);
      expect(useWorkspaces.getState().previewUrls[id]).toBe("http://localhost:5173");
    });

    it("clears the workspace's stale dev-server detection when a url is opened", () => {
      const id = seedActiveWorkspace();
      useWorkspaces.setState({ previewDetections: { [id]: "http://localhost:9999" } });
      useWorkspaces.getState().openPreviewPane(id, "http://localhost:5173");
      expect(useWorkspaces.getState().previewDetections[id]).toBeUndefined();
    });

    it("is a no-op for a nonexistent workspace id", () => {
      expect(() => useWorkspaces.getState().openPreviewPane("nonexistent-workspace-id", "http://localhost:5173")).not.toThrow();
    });
  });

  describe("setAttachHoverTarget (#328)", () => {
    it("sets attachHoverPtyId to the given pty id", () => {
      useWorkspaces.getState().setAttachHoverTarget("pty-1");
      expect(useWorkspaces.getState().attachHoverPtyId).toBe("pty-1");
    });

    it("clears attachHoverPtyId back to null", () => {
      useWorkspaces.getState().setAttachHoverTarget("pty-1");
      useWorkspaces.getState().setAttachHoverTarget(null);
      expect(useWorkspaces.getState().attachHoverPtyId).toBeNull();
    });
  });

  describe("setWindowFocused (#405)", () => {
    it("defaults to true", () => {
      expect(useWorkspaces.getState().windowFocused).toBe(true);
    });

    it("sets windowFocused to false", () => {
      useWorkspaces.getState().setWindowFocused(false);
      expect(useWorkspaces.getState().windowFocused).toBe(false);
    });

    it("sets windowFocused back to true", () => {
      useWorkspaces.getState().setWindowFocused(false);
      useWorkspaces.getState().setWindowFocused(true);
      expect(useWorkspaces.getState().windowFocused).toBe(true);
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
    const w2Blueprint = { root: { type: "leaf", kind: "agent", name: "keep", agentId: "claude" }, activeIndex: 0 };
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

describe("useWorkspaces.reorganizeLayout", () => {
  function openedWith(count: number) {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    for (let i = 0; i < count; i += 1) useWorkspaces.getState().addSession("ws-1");
    return leavesOf("ws-1").map((l) => l.session.sessionId);
  }

  function paneLeaf(sessionId: string): LeafNode {
    return makeLeaf({ sessionId, kind: "agent", status: "idle" } as Session);
  }

  function paneSplit(
    direction: SplitNode["direction"],
    children: PaneNode[],
    sizes: number[],
  ): SplitNode {
    return { id: crypto.randomUUID(), type: "split", direction, children, sizes };
  }

  // Seeds a hand-built tree so the no-op check runs against a shape
  // reorganizePaneTree can't produce by splitting alone.
  function openedWithLayout(root: PaneNode) {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      layouts: { "ws-1": { root, activeSessionId: collectLeaves(root)[0].session.sessionId } },
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
  }

  function expectNoOp(rootBefore: PaneNode | null) {
    expect(layoutOf("ws-1").root).toBe(rootBefore);
    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);
  }

  function expectRebuilt(rootBefore: PaneNode | null) {
    expect(layoutOf("ws-1").root).not.toBe(rootBefore);
    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(1);
  }

  it("no-ops for a workspace with no layout", () => {
    vi.useFakeTimers();
    openedWith(4);
    const before = useWorkspaces.getState().layouts;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ghost");

    expect(useWorkspaces.getState().layouts).toBe(before);
    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);
    vi.useRealTimers();
  });

  it("no-ops when the layout has a null root", () => {
    vi.useFakeTimers();
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    expect(layoutOf("ws-1").root).toBeNull();
    const before = useWorkspaces.getState().layouts;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    expect(useWorkspaces.getState().layouts).toBe(before);
    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);
    vi.useRealTimers();
  });

  it("no-ops when the layout holds a single pane", () => {
    vi.useFakeTimers();
    openedWith(1);
    const rootBefore = layoutOf("ws-1").root;
    const layoutsBefore = useWorkspaces.getState().layouts;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
    expect(layoutOf("ws-1").root).toBe(rootBefore);
    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);
    vi.useRealTimers();
  });

  it("rebuilds the tree, preserves every session and the active pane, and persists", () => {
    vi.useFakeTimers();
    const ids = openedWith(4);
    const activeBefore = layoutOf("ws-1").activeSessionId;
    const rootBefore = layoutOf("ws-1").root;
    const sessionsBefore = leavesOf("ws-1").map((l) => l.session);
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    const root = layoutOf("ws-1").root;
    expect(root).not.toBe(rootBefore);
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.direction).toBe("vertical");
    expect(root.children).toHaveLength(2); // 4 leaves → 2×2 grid
    // Uniquely true of the rebuilt grid (the pre-reorganize fixture is one
    // horizontal split of all four leaves): two horizontal rows of two.
    expect(root.children.map((c) => c.type === "split" && c.direction)).toEqual(["horizontal", "horizontal"]);
    expect(root.children.map((c) => collectLeaves(c).map((l) => l.session.sessionId))).toEqual([
      [ids[0], ids[1]],
      [ids[2], ids[3]],
    ]);

    const after = leavesOf("ws-1");
    expect(after.map((l) => l.session.sessionId).sort()).toEqual([...ids].sort());
    expect(after.map((l) => l.session)).toEqual(expect.arrayContaining(sessionsBefore));
    expect(layoutOf("ws-1").activeSessionId).toBe(activeBefore);

    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(0);
    vi.advanceTimersByTime(900);
    expect(mockSet.mock.calls.filter(([k]) => k === "saved-sessions")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("no-ops when the layout is already a canonical two-pane row", () => {
    vi.useFakeTimers();
    openedWith(2);
    const rootBefore = layoutOf("ws-1").root;
    const layoutsBefore = useWorkspaces.getState().layouts;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    expect(useWorkspaces.getState().layouts).toBe(layoutsBefore);
    expectNoOp(rootBefore);
    vi.useRealTimers();
  });

  it("no-ops when a nested grid already matches the canonical shape", () => {
    vi.useFakeTimers();
    openedWithLayout(
      paneSplit(
        "vertical",
        [
          paneSplit("horizontal", [paneLeaf("s-1"), paneLeaf("s-2")], [0.5, 0.5]),
          paneSplit("horizontal", [paneLeaf("s-3"), paneLeaf("s-4")], [0.5, 0.5]),
        ],
        [0.5, 0.5],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    expectNoOp(rootBefore);
    vi.useRealTimers();
  });

  it("no-ops when sizes differ only by a floating-point epsilon", () => {
    vi.useFakeTimers();
    openedWithLayout(
      paneSplit(
        "vertical",
        [
          paneSplit("horizontal", [paneLeaf("s-1"), paneLeaf("s-2")], [0.5 + 1e-12, 0.5 - 1e-12]),
          paneSplit("horizontal", [paneLeaf("s-3"), paneLeaf("s-4")], [0.5, 0.5]),
        ],
        [0.5 - 1e-12, 0.5 + 1e-12],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    expectNoOp(rootBefore);
    vi.useRealTimers();
  });

  it("rebuilds when a nested row's sizes differ from the canonical grid", () => {
    vi.useFakeTimers();
    openedWithLayout(
      paneSplit(
        "vertical",
        [
          paneSplit("horizontal", [paneLeaf("s-1"), paneLeaf("s-2")], [0.7, 0.3]),
          paneSplit("horizontal", [paneLeaf("s-3"), paneLeaf("s-4")], [0.5, 0.5]),
        ],
        [0.5, 0.5],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    const root = layoutOf("ws-1").root;
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.children.map((c) => c.type === "split" && c.sizes)).toEqual([[0.5, 0.5], [0.5, 0.5]]);
    expectRebuilt(rootBefore);
    vi.useRealTimers();
  });

  it("rebuilds when a nested row's direction is transposed", () => {
    vi.useFakeTimers();
    openedWithLayout(
      paneSplit(
        "vertical",
        [
          paneSplit("vertical", [paneLeaf("s-1"), paneLeaf("s-2")], [0.5, 0.5]),
          paneSplit("horizontal", [paneLeaf("s-3"), paneLeaf("s-4")], [0.5, 0.5]),
        ],
        [0.5, 0.5],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    const root = layoutOf("ws-1").root;
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.children.map((c) => c.type === "split" && c.direction)).toEqual(["horizontal", "horizontal"]);
    expectRebuilt(rootBefore);
    vi.useRealTimers();
  });

  it("rebuilds when a child is a leaf where the canonical grid has a row", () => {
    vi.useFakeTimers();
    // 3 leaves canonicalise to vertical[horizontal[s-1, s-2], s-3] — this
    // fixture has the leaf and the row the other way round.
    openedWithLayout(
      paneSplit(
        "vertical",
        [paneLeaf("s-1"), paneSplit("horizontal", [paneLeaf("s-2"), paneLeaf("s-3")], [0.5, 0.5])],
        [0.5, 0.5],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    const root = layoutOf("ws-1").root;
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.children.map((c) => c.type)).toEqual(["split", "leaf"]);
    expectRebuilt(rootBefore);
    vi.useRealTimers();
  });

  it("rebuilds a malformed split whose sizes array is longer than its children", () => {
    vi.useFakeTimers();
    openedWithLayout(
      paneSplit(
        "vertical",
        [
          paneSplit("horizontal", [paneLeaf("s-1"), paneLeaf("s-2")], [0.5, 0.5]),
          paneSplit("horizontal", [paneLeaf("s-3"), paneLeaf("s-4")], [0.5, 0.5]),
        ],
        [0.5, 0.5, 0.5],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    const root = layoutOf("ws-1").root;
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.sizes).toEqual([0.5, 0.5]);
    expectRebuilt(rootBefore);
    vi.useRealTimers();
  });

  it("rebuilds when the root has a different number of children than the canonical grid", () => {
    vi.useFakeTimers();
    openedWithLayout(
      paneSplit(
        "vertical",
        [
          paneSplit("horizontal", [paneLeaf("s-1"), paneLeaf("s-2")], [0.5, 0.5]),
          paneLeaf("s-3"),
          paneLeaf("s-4"),
        ],
        [1 / 3, 1 / 3, 1 / 3],
      ),
    );
    const rootBefore = layoutOf("ws-1").root;
    mockSet.mockClear();

    useWorkspaces.getState().reorganizeLayout("ws-1");

    const root = layoutOf("ws-1").root;
    if (root?.type !== "split") throw new Error("expected split root");
    expect(root.children).toHaveLength(2);
    expectRebuilt(rootBefore);
    vi.useRealTimers();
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

describe("useActiveSessionAccountId", () => {
  it("is the focused pane's Claude account in the active workspace", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    const { result } = renderHook(() => useActiveSessionAccountId());
    expect(result.current).toBeUndefined();
    act(() => useWorkspaces.getState().addSession("ws-1", { accountId: "p-1" }));
    expect(result.current).toBe("p-1");
  });

  it("is undefined with no active workspace", () => {
    useWorkspaces.setState({ activeId: undefined } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    expect(renderHook(() => useActiveSessionAccountId()).result.current).toBeUndefined();
  });
});

describe("useActiveLayout", () => {  it("returns undefined when no workspace is active", () => {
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
    let returned: boolean | undefined;
    expect(() => { returned = useWorkspaces.getState().focusNextBlockedSession(); }).not.toThrow();
    expect(returned).toBe(false);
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

  it("is a no-op and returns false when the only blocked session is already focused", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const [only] = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", only, "blocked");
    useWorkspaces.getState().focusSession("ws-1", only);

    const returned = useWorkspaces.getState().focusNextBlockedSession();

    expect(returned).toBe(false);
    expect(layoutOf("ws-1").activeSessionId).toBe(only);
  });
});

describe("useWorkspaces.focusPreviousBlockedSession", () => {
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
    let returned: boolean | undefined;
    expect(() => { returned = useWorkspaces.getState().focusPreviousBlockedSession(); }).not.toThrow();
    expect(returned).toBe(false);
    expect(layoutOf("ws-1").activeSessionId).toBe(before);
  });

  it("lands on the last blocked session (not len-2) when the active session isn't itself blocked", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    const [first, second, third] = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", first, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-1", second, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-1", third, "blocked");
    // Focus a session that is NOT in the blocked queue (currentIdx === -1).
    useWorkspaces.setState({ layouts: { "ws-1": { ...layoutOf("ws-1"), activeSessionId: "" } } } as unknown as Parameters<typeof useWorkspaces.setState>[0]);

    useWorkspaces.getState().focusPreviousBlockedSession();

    expect(layoutOf("ws-1").activeSessionId).toBe(third);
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

    useWorkspaces.getState().focusPreviousBlockedSession();

    expect(useWorkspaces.getState().activeId).toBe("ws-2");
    expect(layoutOf("ws-2").activeSessionId).toBe(blockedId);
  });

  it("cycles to the previous blocked session when already focused on one", () => {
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

    useWorkspaces.getState().focusPreviousBlockedSession();

    expect(layoutOf("ws-1").activeSessionId).toBe(first);
  });

  it("wraps around from the first blocked session back to the last", () => {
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

    useWorkspaces.getState().focusPreviousBlockedSession();

    expect(layoutOf("ws-1").activeSessionId).toBe(second);
  });

  it("is a no-op and returns false when the only blocked session is already focused", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const [only] = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", only, "blocked");
    useWorkspaces.getState().focusSession("ws-1", only);

    const returned = useWorkspaces.getState().focusPreviousBlockedSession();

    expect(returned).toBe(false);
    expect(layoutOf("ws-1").activeSessionId).toBe(only);
  });
});

describe("collectSessionIds", () => {
  it("returns an empty array when no workspace has a layout", () => {
    const ws = makeWs({ id: "ws-1" });
    expect(collectSessionIds([ws], {}, () => true)).toEqual([]);
  });

  it("filters leaves across every workspace by the given predicate", () => {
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
    useWorkspaces.getState().addSession("ws-2");
    const [s1] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const [s2] = leavesOf("ws-2").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", s1, "blocked");
    // ws-2's session is left at its default (non-blocked) status.

    const ids = collectSessionIds(
      useWorkspaces.getState().workspaces,
      useWorkspaces.getState().layouts,
      (session) => session.status === "blocked",
    );

    expect(ids).toEqual([{ workspaceId: "ws-1", sessionId: s1 }]);
    expect(s2).toBeDefined();
  });
});

describe("collectBlockedQueue", () => {
  it("returns an empty array when no workspace has a layout", () => {
    const ws = makeWs({ id: "ws-1" });
    expect(collectBlockedQueue([ws], {})).toEqual([]);
  });

  it("collects blocked leaves across every workspace in order", () => {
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
    useWorkspaces.getState().addSession("ws-2");
    const [s1] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const [s2] = leavesOf("ws-2").map((l) => l.session.sessionId);
    useWorkspaces.getState().applySessionEvent("ws-1", s1, "blocked");
    useWorkspaces.getState().applySessionEvent("ws-2", s2, "blocked");

    const queue = collectBlockedQueue(useWorkspaces.getState().workspaces, useWorkspaces.getState().layouts);

    expect(queue).toEqual([
      { workspaceId: "ws-1", sessionId: s1 },
      { workspaceId: "ws-2", sessionId: s2 },
    ]);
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
  it("create stores launchDefaults", async () => {
    const id = await useWorkspaces.getState().create({
      name: "w", folder: "/p", agentId: "claude", projectId: "p1", launchDefaults: { model: "opus" },
    });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.launchDefaults).toEqual({ model: "opus" });
  });

  it("updateLaunchDefaults stores exactly what's passed", async () => {
    const id = await useWorkspaces.getState().create({ name: "w", folder: "/p", agentId: "claude", projectId: "p1" });
    await useWorkspaces.getState().updateLaunchDefaults(id, { planMode: true });
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.launchDefaults).toEqual({ planMode: true });
  });

  it("updateLaunchDefaults stores an empty object as-is (does not clear to undefined)", async () => {
    const id = await useWorkspaces.getState().create({
      name: "w", folder: "/p", agentId: "claude", projectId: "p1", launchDefaults: { model: "opus" },
    });
    await useWorkspaces.getState().updateLaunchDefaults(id, {});
    const ws = useWorkspaces.getState().workspaces.find((w) => w.id === id)!;
    expect(ws.launchDefaults).toEqual({});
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
    expect(agentLeaf.session.launchOptions).toEqual({ model: "opus", planMode: undefined, extraArgs: undefined, accountId: undefined });
  });

  it("addSession inherits the workspace's default Claude account", async () => {
    const ws = makeWs({ id: "ws-1", launchDefaults: { accountId: "p-1" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1", { accountId: "p-2" });
    useWorkspaces.getState().addSession("ws-1", { accountId: "" });
    const accounts = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root).map((l) => l.session.launchOptions?.accountId);
    // A per-session pick, including the explicit host default (""), beats the workspace default.
    expect(accounts).toEqual(["p-1", "p-2", ""]);
  });

  it("addSession override beats workspace defaults", async () => {    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "opus" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1", { model: "sonnet" });
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "sonnet", planMode: undefined, extraArgs: undefined, accountId: undefined });
  });

  it("splitPane resolves a new agent pane's launchOptions from workspace defaults", async () => {
    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "opus" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const first = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root)[0].session.sessionId;
    useWorkspaces.getState().splitPane("ws-1", first, "vertical", "agent");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const newLeaf = leaves.find((l) => l.session.sessionId !== first)!;
    expect(newLeaf.session.launchOptions).toEqual({ model: "opus", planMode: undefined, extraArgs: undefined });
  });

  it("splitPane override beats workspace defaults", async () => {
    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "opus" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const first = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root)[0].session.sessionId;
    useWorkspaces.getState().splitPane("ws-1", first, "vertical", "agent", { model: "sonnet" });
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const newLeaf = leaves.find((l) => l.session.sessionId !== first)!;
    expect(newLeaf.session.launchOptions).toEqual({ model: "sonnet", planMode: undefined, extraArgs: undefined });
  });

  it("splitPane leaves launchOptions undefined for non-agent kinds regardless of workspace defaults", async () => {
    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "opus" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const first = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root)[0].session.sessionId;
    useWorkspaces.getState().splitPane("ws-1", first, "vertical", "terminal");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const newLeaf = leaves.find((l) => l.session.sessionId !== first)!;
    expect(newLeaf.session.launchOptions).toBeUndefined();
  });

  it("addSession falls back to the project's launch defaults when the workspace has none", async () => {
    useProjects.setState({
      projects: [{ id: "p1", name: "P", folders: [], defaultAgentId: "claude", createdAt: 0, launchDefaults: { model: "opus" } }],
      loaded: true,
    });
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "opus", planMode: undefined, extraArgs: undefined, accountId: undefined });
  });

  it("addSession lets the workspace's own launch defaults override the project's per field", async () => {
    useProjects.setState({
      projects: [{ id: "p1", name: "P", folders: [], defaultAgentId: "claude", createdAt: 0, launchDefaults: { model: "opus", planMode: true } }],
      loaded: true,
    });
    const ws = makeWs({ id: "ws-1", launchDefaults: { model: "sonnet" } });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "sonnet", planMode: true, extraArgs: undefined });
  });

  afterEach(() => {
    useSettings.setState({ defaultLaunchOptions: undefined });
  });

  it("addSession falls back to the global default launch options when neither project nor workspace has any (#407)", async () => {
    useSettings.setState({ defaultLaunchOptions: { model: "opus", planMode: true } });
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "opus", planMode: true, extraArgs: undefined });
  });

  it("addSession lets the project's launch defaults override the global default per field (#407)", async () => {
    useSettings.setState({ defaultLaunchOptions: { model: "opus", planMode: true } });
    useProjects.setState({
      projects: [{ id: "p1", name: "P", folders: [], defaultAgentId: "claude", createdAt: 0, launchDefaults: { model: "sonnet" } }],
      loaded: true,
    });
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: "ws-1",
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession("ws-1");
    const leaves = collectLeaves(useWorkspaces.getState().layouts["ws-1"].root);
    const agentLeaf = leaves.find((l) => l.session.kind === "agent")!;
    expect(agentLeaf.session.launchOptions).toEqual({ model: "sonnet", planMode: true, extraArgs: undefined });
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
      previewDetections: {},
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        panelCollapsedByWorkspace: {},
        panelActiveTabByWorkspace: {},
      },
    });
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
      expect(opts.action.label).toBe("Open browser");
    });

    it("is a no-op when the same URL is already detected (no duplicate toast)", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      expect(mockToast).toHaveBeenCalledOnce();
    });

    it("dismisses the toast when Open browser is clicked", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      const [, opts] = mockToast.mock.calls[0];
      opts.action.onClick();
      expect(mockToast.dismiss).toHaveBeenCalledWith("toast-id-1");
    });

    it("reveals the panel on the preview tab when Open browser is clicked, so a collapsed panel opens directly to it (#403)", () => {
      useWorkspaces.getState().setDetectedPreviewUrl("ws-1", "http://localhost:5173");
      const [, opts] = mockToast.mock.calls[0];
      opts.action.onClick();
      expect(useSettings.getState().layout.panelCollapsedByWorkspace["ws-1"]).toBe(false);
      expect(useSettings.getState().layout.panelActiveTabByWorkspace["ws-1"]).toBe("preview");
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

// #493: Dashboard/CommandPalette/NotificationCenter/ManagedAccountsSection
// used to subscribe to the raw `layouts` tree, so ANY field on ANY session
// (liveCwd, shellReady, unread, a rename, …) — not just an actual status
// transition — invalidated it and re-rendered every one of them. These
// derived selectors are scoped/primitive-valued so useShallow's one-level
// comparison filters that noise out: the hook keeps returning the exact same
// reference (so a consumer relying on it doesn't re-render) until something
// it actually cares about changes.
describe("derived selectors avoid over-invalidation (#493)", () => {
  beforeEach(() => reset());

  function seedWorkspaceWithSession() {
    const ws = makeWs();
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: ws.id,
      layouts: { [ws.id]: { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().addSession(ws.id);
    const sid = leavesOf(ws.id)[0].session.sessionId;
    return { wsId: ws.id, sid };
  }

  it("useSessionStatusMap keeps the same reference on an unrelated field change, a new one on a real status transition", () => {
    const { wsId, sid } = seedWorkspaceWithSession();
    const { result } = renderHook(() => useSessionStatusMap());
    const before = result.current;
    expect(before[sid]).toBe("working");

    act(() => { useWorkspaces.getState().updateLiveCwd(wsId, sid, "/tmp/elsewhere"); });
    expect(result.current).toBe(before);

    act(() => { useWorkspaces.getState().applySessionEvent(wsId, sid, "blocked"); });
    expect(result.current).not.toBe(before);
    expect(result.current[sid]).toBe("blocked");
  });

  it("useSessionUnreadMap keeps the same reference on an unrelated field change, a new one when unread itself flips", () => {
    const { wsId, sid } = seedWorkspaceWithSession();
    // Not the focused pane, so the blocked transition below lights `unread`.
    act(() => { useWorkspaces.setState({ activeId: undefined }); });
    act(() => { useWorkspaces.getState().applySessionEvent(wsId, sid, "blocked"); });
    expect(leavesOf(wsId)[0].session.unread).toBe(true);

    const { result } = renderHook(() => useSessionUnreadMap());
    const before = result.current;
    expect(before[sid]).toBe(true);

    act(() => { useWorkspaces.getState().renameSession(wsId, sid, "custom name"); });
    expect(result.current).toBe(before);

    act(() => { useWorkspaces.getState().clearSessionUnread(wsId, sid); });
    expect(result.current).not.toBe(before);
    expect(result.current[sid]).toBe(false);
  });
});

