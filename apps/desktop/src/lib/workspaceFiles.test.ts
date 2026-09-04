import { describe, it, expect, vi, beforeEach } from "vitest";

const mockInvoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

import { fetchWorkspaceFiles, fetchDirEntries } from "./workspaceFiles";

beforeEach(() => {
  mockInvoke.mockClear();
});

describe("fetchWorkspaceFiles", () => {
  it("lists local workspace files with no remoteHost", async () => {
    mockInvoke.mockResolvedValue(["a.ts", "b.ts"]);
    await fetchWorkspaceFiles("/repo");
    expect(mockInvoke).toHaveBeenCalledWith("list_workspace_files", { folder: "/repo" });
  });

  it("lists remote workspace files, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue(["a.ts"]);
    await fetchWorkspaceFiles("/repo", "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("list_remote_workspace_files", { folder: "/repo", host: "myhost" });
  });

  it("resolves with the data returned by invoke", async () => {
    const files = ["a.ts", "b.ts"];
    mockInvoke.mockResolvedValue(files);
    await expect(fetchWorkspaceFiles("/f")).resolves.toEqual(files);
  });
});

describe("fetchDirEntries", () => {
  it("lists local directory entries with no remoteHost", async () => {
    mockInvoke.mockResolvedValue([{ name: "src", is_dir: true }]);
    await fetchDirEntries("/repo", false);
    expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", { folder: "/repo", showIgnored: false });
  });

  it("lists remote directory entries, passing the host, when remoteHost is set", async () => {
    mockInvoke.mockResolvedValue([]);
    await fetchDirEntries("/repo", true, "myhost");
    expect(mockInvoke).toHaveBeenCalledWith("remote_read_dir", { folder: "/repo", showIgnored: true, host: "myhost" });
  });

  it("resolves with the entries returned by invoke", async () => {
    const entries = [{ name: "src", is_dir: true }, { name: "README.md", is_dir: false }];
    mockInvoke.mockResolvedValue(entries);
    await expect(fetchDirEntries("/repo", false)).resolves.toEqual(entries);
  });
});
