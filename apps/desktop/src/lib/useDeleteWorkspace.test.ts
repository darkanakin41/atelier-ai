import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockRemove, mockAnnounce } = vi.hoisted(() => ({
  mockRemove: vi.fn(() => Promise.resolve()),
  mockAnnounce: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { remove: typeof mockRemove }) => unknown) => sel({ remove: mockRemove }),
}));
vi.mock("@/store/announcer", () => ({
  useAnnouncer: { getState: () => ({ announce: mockAnnounce }) },
}));

import { useDeleteWorkspace } from "./useDeleteWorkspace";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useDeleteWorkspace", () => {
  it("removes the workspace, then announces the deletion", async () => {
    const { result } = renderHook(() => useDeleteWorkspace());
    await result.current({ id: "ws-1", name: "My Project" } as Workspace);
    expect(mockRemove).toHaveBeenCalledWith("ws-1");
    expect(mockAnnounce).toHaveBeenCalledWith("Workspace My Project deleted");
  });

  it("does not announce when removal fails", async () => {
    mockRemove.mockRejectedValueOnce(new Error("disk full"));
    const { result } = renderHook(() => useDeleteWorkspace());
    await expect(result.current({ id: "ws-1", name: "My Project" } as Workspace)).rejects.toThrow("disk full");
    expect(mockAnnounce).not.toHaveBeenCalled();
  });
});
