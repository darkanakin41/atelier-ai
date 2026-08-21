import { describe, it, expect, vi, beforeEach } from "vitest";

const openDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));

const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn(() => Promise.resolve("p1")));
vi.mock("@/store/workspaces", () => ({
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
}));

import { openFolderAsWorkspace } from "./openFolderWorkspace";

describe("openFolderAsWorkspace", () => {
  const createWorkspace = vi.fn(() => Promise.resolve("new-id"));

  beforeEach(() => {
    openDialog.mockReset();
    mockFindOrCreateProjectByFolder.mockReset().mockResolvedValue("p1");
    createWorkspace.mockReset().mockResolvedValue("new-id");
  });

  it("returns undefined and creates nothing when the picker is cancelled", async () => {
    openDialog.mockResolvedValue(null);
    const id = await openFolderAsWorkspace("claude", createWorkspace);
    expect(id).toBeUndefined();
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(createWorkspace).not.toHaveBeenCalled();
  });

  it("finds-or-creates the project and creates a workspace named after the folder", async () => {
    openDialog.mockResolvedValue("/home/me/my-app");
    const id = await openFolderAsWorkspace("claude", createWorkspace);
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/home/me/my-app", "claude");
    expect(createWorkspace).toHaveBeenCalledWith({
      name: "my-app",
      folder: "/home/me/my-app",
      agentId: "claude",
      projectId: "p1",
    });
    expect(id).toBe("new-id");
  });

  it("ignores a multi-select array result from the dialog", async () => {
    openDialog.mockResolvedValue(["/a", "/b"]);
    const id = await openFolderAsWorkspace("claude", createWorkspace);
    expect(id).toBeUndefined();
    expect(createWorkspace).not.toHaveBeenCalled();
  });
});
