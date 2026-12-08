import { describe, it, expect, vi, beforeEach } from "vitest";
import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { makeLeaf } from "@/lib/paneTree";
import type { Session, WorkspaceLayout } from "@/lib/workspaceTypes";
import type { Workspace } from "./workspaces";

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

type MockWorkspacesState = {
  workspaces: Workspace[];
  layouts: Record<string, WorkspaceLayout>;
  activeId?: string;
};

const useWorkspaces = create(
  subscribeWithSelector<MockWorkspacesState>(() => ({
    workspaces: [],
    layouts: {},
    activeId: undefined,
  })),
);

vi.mock("./workspaces", () => ({ useWorkspaces }));

const { useSessionMru } = await import("./sessionMru");

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  } as Workspace;
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    sessionId: "s-1",
    kind: "agent",
    status: "working",
    ...overrides,
  } as Session;
}

beforeEach(() => {
  useSessionMru.setState({ entries: [], loaded: false });
  useWorkspaces.setState({ workspaces: [], layouts: {}, activeId: undefined });
  mockGet.mockReset();
  mockSet.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockResolvedValue(undefined);
});

describe("useSessionMru.load", () => {
  it("applies an empty array when nothing is saved", async () => {
    mockGet.mockResolvedValue(null);
    await useSessionMru.getState().load();
    expect(useSessionMru.getState().entries).toEqual([]);
    expect(useSessionMru.getState().loaded).toBe(true);
  });

  it("restores persisted entries", async () => {
    const saved = [{ workspaceId: "ws-1", sessionId: "s-1", workspaceName: "My Project", sessionKind: "agent", agentId: "claude", timestamp: 1 }];
    mockGet.mockResolvedValue(saved);
    await useSessionMru.getState().load();
    expect(useSessionMru.getState().entries).toEqual(saved);
    expect(mockGet).toHaveBeenCalledWith("entries");
  });
});

describe("useSessionMru.record", () => {
  it("adds an entry", () => {
    useSessionMru.getState().record({ workspaceId: "ws-1", sessionId: "s-1", workspaceName: "My Project", sessionKind: "agent", agentId: "claude" });
    expect(useSessionMru.getState().entries).toHaveLength(1);
  });

  it("persists the updated entries to the store", () => {
    useSessionMru.getState().record({ workspaceId: "ws-1", sessionId: "s-1", workspaceName: "My Project", sessionKind: "agent", agentId: "claude" });
    expect(mockSet).toHaveBeenCalledWith("entries", [
      expect.objectContaining({ workspaceId: "ws-1", sessionId: "s-1" }),
    ]);
  });

  it("prepends new entries (most recent first)", () => {
    const record = useSessionMru.getState().record;
    record({ workspaceId: "ws-1", sessionId: "s-1", workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    record({ workspaceId: "ws-1", sessionId: "s-2", workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    const entries = useSessionMru.getState().entries;
    expect(entries[0].sessionId).toBe("s-2");
    expect(entries[1].sessionId).toBe("s-1");
  });

  it("deduplicates by sessionId, moving existing entry to front", () => {
    const record = useSessionMru.getState().record;
    record({ workspaceId: "ws-1", sessionId: "s-1", workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    record({ workspaceId: "ws-1", sessionId: "s-2", workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    record({ workspaceId: "ws-1", sessionId: "s-1", workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    const entries = useSessionMru.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0].sessionId).toBe("s-1");
  });

  it("caps the list at 15 entries", () => {
    const record = useSessionMru.getState().record;
    for (let i = 0; i < 20; i++) {
      record({ workspaceId: "ws-1", sessionId: `s-${i}`, workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    }
    expect(useSessionMru.getState().entries).toHaveLength(15);
  });

  it("keeps the most recently added when capping", () => {
    const record = useSessionMru.getState().record;
    for (let i = 0; i < 20; i++) {
      record({ workspaceId: "ws-1", sessionId: `s-${i}`, workspaceName: "A", sessionKind: "agent", agentId: "claude" });
    }
    const ids = useSessionMru.getState().entries.map((e) => e.sessionId);
    expect(ids).toContain("s-19");
    expect(ids).not.toContain("s-0");
  });
});

describe("useWorkspaces subscribe wiring", () => {
  it("records the pane's own agent, not the workspace default", () => {
    const session = makeSession({ sessionId: "s-oc", agentId: "opencode" });
    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: makeLeaf(session), activeSessionId: "s-oc" } },
      activeId: "ws-1",
    });
    expect(useSessionMru.getState().entries[0]).toMatchObject({ sessionId: "s-oc", agentId: "opencode" });
  });

  it("records an entry when the active session changes to a real session", () => {
    const session = makeSession({ sessionId: "s-1", kind: "terminal", name: "Shell" });
    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: makeLeaf(session), activeSessionId: "s-1" } },
      activeId: "ws-1",
    });
    const entries = useSessionMru.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      workspaceId: "ws-1",
      sessionId: "s-1",
      workspaceName: "My Project",
      sessionKind: "terminal",
      sessionName: "Shell",
      agentId: "claude",
    });
  });

  it("does not record when activeId or activeSessionId is missing", () => {
    useWorkspaces.setState({ workspaces: [makeWs()], layouts: {}, activeId: "ws-1" });
    expect(useSessionMru.getState().entries).toHaveLength(0);

    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: null, activeSessionId: "" } },
      activeId: undefined,
    });
    expect(useSessionMru.getState().entries).toHaveLength(0);
  });

  it("does not record twice for the same (workspaceId, sessionId) pair", () => {
    const session = makeSession({ sessionId: "s-1" });
    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: makeLeaf(session), activeSessionId: "s-1" } },
      activeId: "ws-1",
    });
    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: makeLeaf(session), activeSessionId: "s-1" } },
      activeId: "ws-1",
    });
    expect(useSessionMru.getState().entries).toHaveLength(1);
  });

  it("records a fresh entry when the active session changes within the same workspace", () => {
    const session1 = makeSession({ sessionId: "s-1" });
    const session2 = makeSession({ sessionId: "s-2" });
    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: makeLeaf(session1), activeSessionId: "s-1" } },
      activeId: "ws-1",
    });
    useWorkspaces.setState({
      workspaces: [makeWs()],
      layouts: { "ws-1": { root: makeLeaf(session2), activeSessionId: "s-2" } },
      activeId: "ws-1",
    });
    const entries = useSessionMru.getState().entries;
    expect(entries).toHaveLength(2);
    expect(entries[0].sessionId).toBe("s-2");
  });
});
