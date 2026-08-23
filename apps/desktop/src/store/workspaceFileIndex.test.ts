import { describe, it, expect, beforeEach, vi } from "vitest";

const { mockFetch } = vi.hoisted(() => ({ mockFetch: vi.fn() }));
vi.mock("@/lib/workspaceFiles", () => ({ fetchWorkspaceFiles: mockFetch }));

import { useWorkspaceFileIndex } from "./workspaceFileIndex";

describe("useWorkspaceFileIndex", () => {
  beforeEach(() => {
    useWorkspaceFileIndex.setState({ entries: {}, generations: {} });
    mockFetch.mockReset();
  });

  it("starts with no entries", () => {
    expect(useWorkspaceFileIndex.getState().entries).toEqual({});
  });

  it("load() marks the workspace loading, then done with the fetched files", async () => {
    let resolveFetch!: (files: string[]) => void;
    mockFetch.mockReturnValue(new Promise((resolve) => { resolveFetch = resolve; }));

    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    expect(mockFetch).toHaveBeenCalledWith("/repo", undefined);
    expect(useWorkspaceFileIndex.getState().entries["ws-1"]).toEqual({ status: "loading", files: [] });

    resolveFetch(["a.ts", "b.ts"]);
    await Promise.resolve();
    await Promise.resolve();

    expect(useWorkspaceFileIndex.getState().entries["ws-1"]).toEqual({ status: "done", files: ["a.ts", "b.ts"] });
  });

  it("load() passes remoteHost through", () => {
    mockFetch.mockReturnValue(new Promise(() => {}));
    useWorkspaceFileIndex.getState().load("ws-1", "/repo", "dev.example.com");
    expect(mockFetch).toHaveBeenCalledWith("/repo", "dev.example.com");
  });

  it("load() is a no-op while an entry already exists for the workspace", () => {
    useWorkspaceFileIndex.setState({ entries: { "ws-1": { status: "done", files: ["x.ts"] } } });
    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("load() marks the workspace as errored (not silently done) when the fetch rejects", async () => {
    mockFetch.mockRejectedValue(new Error("nope"));
    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    await Promise.resolve();
    await Promise.resolve();
    expect(useWorkspaceFileIndex.getState().entries["ws-1"]).toEqual({ status: "error", files: [] });
  });

  it("load() retries after a previous error, rather than caching the failure forever", () => {
    useWorkspaceFileIndex.setState({ entries: { "ws-1": { status: "error", files: [] } } });
    mockFetch.mockReturnValue(new Promise(() => {}));
    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    expect(mockFetch).toHaveBeenCalledWith("/repo", undefined);
  });

  it("invalidate() removes the cached entry so a later load() refetches", () => {
    useWorkspaceFileIndex.setState({ entries: { "ws-1": { status: "done", files: ["x.ts"] } } });
    useWorkspaceFileIndex.getState().invalidate("ws-1");
    expect(useWorkspaceFileIndex.getState().entries).not.toHaveProperty("ws-1");

    mockFetch.mockReturnValue(new Promise(() => {}));
    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    expect(mockFetch).toHaveBeenCalled();
  });

  it("invalidate() is a no-op for a workspace with no cached entry", () => {
    const before = useWorkspaceFileIndex.getState().entries;
    useWorkspaceFileIndex.getState().invalidate("missing");
    expect(useWorkspaceFileIndex.getState().entries).toBe(before);
  });

  it("drops a fetch that resolves after invalidate() superseded it, instead of resurrecting the stale list", async () => {
    let resolveFetch!: (files: string[]) => void;
    mockFetch.mockReturnValue(new Promise((resolve) => { resolveFetch = resolve; }));

    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    useWorkspaceFileIndex.getState().invalidate("ws-1");
    expect(useWorkspaceFileIndex.getState().entries).not.toHaveProperty("ws-1");

    resolveFetch(["stale.ts"]);
    await Promise.resolve();
    await Promise.resolve();

    expect(useWorkspaceFileIndex.getState().entries).not.toHaveProperty("ws-1");
  });

  it("drops a rejection that lands after invalidate() superseded it", async () => {
    let rejectFetch!: (e: Error) => void;
    mockFetch.mockReturnValue(new Promise((_resolve, reject) => { rejectFetch = reject; }));

    useWorkspaceFileIndex.getState().load("ws-1", "/repo");
    useWorkspaceFileIndex.getState().invalidate("ws-1");
    rejectFetch(new Error("late failure"));
    await Promise.resolve();
    await Promise.resolve();

    expect(useWorkspaceFileIndex.getState().entries).not.toHaveProperty("ws-1");
  });
});
