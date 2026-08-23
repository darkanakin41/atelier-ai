import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

type MockWorkspace = { id: string; projectId: string; pinned?: boolean };
type MockSnapshot = { id: string; name: string; folder: string; agentId: string; remoteHost?: string; projectId?: string; lastOpenedAt: number };
const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as MockWorkspace[],
  history: [] as MockSnapshot[],
  layouts: {} as Record<string, unknown>,
  create: vi.fn(),
  removeHistoryEntry: vi.fn(),
}));
const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
}));

type MockProject = { id: string };
const mockProjectsState = vi.hoisted(() => ({ projects: [] as MockProject[] }));
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: typeof mockProjectsState) => unknown) => sel(mockProjectsState),
}));

import { useRecentHistory, reopenSnapshot } from "./useRecentHistory";

beforeEach(() => {
  vi.clearAllMocks();
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.history = [];
  mockWorkspacesState.layouts = {};
  mockProjectsState.projects = [{ id: "p1" }];
  mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p-fallback");
  mockWorkspacesState.create.mockReset().mockResolvedValue("ws-new");
  toastError.mockReset();
});

describe("useRecentHistory", () => {
  it("returns an empty list when there is no history", () => {
    const { result } = renderHook(() => useRecentHistory(vi.fn()));
    expect(result.current).toEqual([]);
  });

  it("filters to a single project when a projectId is given", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
      { id: "h2", name: "B", folder: "/b", agentId: "claude", projectId: "p2", lastOpenedAt: 1 },
    ];
    const { result } = renderHook(() => useRecentHistory(vi.fn(), "p1"));
    expect(result.current.map((e) => e.snapshot.id)).toEqual(["h1"]);
  });

  it("leaves history unfiltered when no projectId is given", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
      { id: "h2", name: "B", folder: "/b", agentId: "claude", projectId: "p2", lastOpenedAt: 1 },
    ];
    const { result } = renderHook(() => useRecentHistory(vi.fn()));
    expect(result.current.map((e) => e.snapshot.id)).toEqual(["h1", "h2"]);
  });

  it("marks an entry as existing/running/pinned when a live workspace backs it", () => {
    mockWorkspacesState.workspaces = [{ id: "h1", projectId: "p1", pinned: true }];
    mockWorkspacesState.layouts = { h1: {} };
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
    ];
    const { result } = renderHook(() => useRecentHistory(vi.fn()));
    expect(result.current[0]).toMatchObject({ exists: true, running: true, pinned: true });
  });

  it("marks a ghost entry as not existing, not running, unpinned", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
    ];
    const { result } = renderHook(() => useRecentHistory(vi.fn()));
    expect(result.current[0]).toMatchObject({ exists: false, running: false, pinned: undefined });
  });

  it("opens a live workspace directly without recreating it", () => {
    mockWorkspacesState.workspaces = [{ id: "h1", projectId: "p1" }];
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
    ];
    const onOpen = vi.fn();
    const { result } = renderHook(() => useRecentHistory(onOpen));
    act(() => result.current[0].onOpen());
    expect(onOpen).toHaveBeenCalledWith("h1");
    expect(mockWorkspacesState.create).not.toHaveBeenCalled();
  });

  it("recreates a ghost using its own known projectId and opens it", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", remoteHost: "prod", projectId: "p1", lastOpenedAt: 2 },
    ];
    const onOpen = vi.fn();
    const { result } = renderHook(() => useRecentHistory(onOpen));
    act(() => result.current[0].onOpen());
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "A",
        folder: "/a",
        agentId: "claude",
        remoteHost: "prod",
        projectId: "p1",
      }),
    );
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith("ws-new"));
  });

  it("falls back to folder resolution for a snapshot with no projectId", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", lastOpenedAt: 2 },
    ];
    const onOpen = vi.fn();
    const { result } = renderHook(() => useRecentHistory(onOpen));
    act(() => result.current[0].onOpen());
    await waitFor(() => expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/a", "claude", undefined));
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: "p-fallback" }),
      ),
    );
  });

  it("falls back to folder resolution when the snapshot's project no longer exists", async () => {
    mockProjectsState.projects = [{ id: "p2" }];
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
    ];
    const onOpen = vi.fn();
    const { result } = renderHook(() => useRecentHistory(onOpen));
    act(() => result.current[0].onOpen());
    await waitFor(() => expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/a", "claude", undefined));
  });

  it("logs and toasts when recreating fails", async () => {
    const err = new Error("boom");
    mockWorkspacesState.create.mockRejectedValue(err);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
    ];
    const onOpen = vi.fn();
    const { result } = renderHook(() => useRecentHistory(onOpen));
    act(() => result.current[0].onOpen());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not reopen that workspace"));
    expect(consoleError).toHaveBeenCalledWith("Could not reopen workspace from history", err);
    expect(onOpen).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("reopenSnapshot uses a known projectId directly, without a folder lookup", async () => {
    const create = vi.fn().mockResolvedValue("ws-new");
    const id = await reopenSnapshot(
      { name: "A", folder: "/a", agentId: "claude", projectId: "p1" },
      new Set(["p1"]),
      create,
    );
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({ name: "A", folder: "/a", agentId: "claude", remoteHost: undefined, projectId: "p1" });
    expect(id).toBe("ws-new");
  });

  it("reopenSnapshot falls back to folder resolution for an unknown projectId", async () => {
    const create = vi.fn().mockResolvedValue("ws-new");
    const id = await reopenSnapshot(
      { name: "A", folder: "/a", agentId: "claude", remoteHost: "prod", projectId: "gone" },
      new Set(["p1"]),
      create,
    );
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/a", "claude", "prod");
    expect(create).toHaveBeenCalledWith({ name: "A", folder: "/a", agentId: "claude", remoteHost: "prod", projectId: "p-fallback" });
    expect(id).toBe("ws-new");
  });

  it("removes a history entry via onDismiss", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "A", folder: "/a", agentId: "claude", projectId: "p1", lastOpenedAt: 2 },
    ];
    const { result } = renderHook(() => useRecentHistory(vi.fn()));
    act(() => result.current[0].onDismiss());
    expect(mockWorkspacesState.removeHistoryEntry).toHaveBeenCalledWith("h1");
  });
});
