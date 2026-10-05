import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockRename } = vi.hoisted(() => ({ mockRename: vi.fn(() => Promise.resolve()) }));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { rename: typeof mockRename }) => unknown) => sel({ rename: mockRename }),
}));

import { useRenameWorkspace } from "./useRenameWorkspace";

const WORKSPACE = { id: "ws-1", name: "Old Name" } as Workspace;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useRenameWorkspace", () => {
  it("renames to the trimmed draft", async () => {
    const { result } = renderHook(() => useRenameWorkspace());
    await expect(result.current(WORKSPACE, "  New Name  ")).resolves.toBe(true);
    expect(mockRename).toHaveBeenCalledWith("ws-1", "New Name");
  });

  it("skips the store when the name is unchanged", async () => {
    const { result } = renderHook(() => useRenameWorkspace());
    await expect(result.current(WORKSPACE, " Old Name ")).resolves.toBe(true);
    expect(mockRename).not.toHaveBeenCalled();
  });

  it("resolves false for a blank draft without renaming", async () => {
    const { result } = renderHook(() => useRenameWorkspace());
    await expect(result.current(WORKSPACE, "   ")).resolves.toBe(false);
    expect(mockRename).not.toHaveBeenCalled();
  });

  it("propagates a store failure", async () => {
    mockRename.mockRejectedValueOnce(new Error("disk full"));
    const { result } = renderHook(() => useRenameWorkspace());
    await expect(result.current(WORKSPACE, "New Name")).rejects.toThrow("disk full");
  });
});
