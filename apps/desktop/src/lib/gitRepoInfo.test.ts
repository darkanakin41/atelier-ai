import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readGitRepoInfo, readGitStatus, useGitRepoInfo, type GitRepoInfo } from "./gitRepoInfo";

beforeEach(() => {
  mocks.invoke.mockReset();
});

describe("readGitRepoInfo", () => {
  it("invokes read_git_repo_info with the folder", async () => {
    mocks.invoke.mockResolvedValue({ isRepo: false, branch: null, dirtyCount: 0, worktrees: [] });
    await readGitRepoInfo("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/repo" });
  });

  it("resolves the GitRepoInfo the invoke call returns", async () => {
    const info: GitRepoInfo = {
      isRepo: true,
      branch: "main",
      dirtyCount: 2,
      worktrees: [{ path: "/repo-wt", branch: "feature-x", isMain: false }],
    };
    mocks.invoke.mockResolvedValue(info);
    const result = await readGitRepoInfo("/repo");
    expect(result).toEqual(info);
  });

  it("invokes read_remote_git_repo_info with the host when remoteHost is set", async () => {
    mocks.invoke.mockResolvedValue({ isRepo: false, branch: null, dirtyCount: 0, worktrees: [] });
    await readGitRepoInfo("/repo", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_repo_info", {
      folder: "/repo",
      host: "dev.example.com",
    });
  });
});

describe("readGitStatus", () => {
  it("invokes read_git_status with the folder", async () => {
    mocks.invoke.mockResolvedValue({});
    await readGitStatus("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_status", { folder: "/repo" });
  });

  it("resolves the status map the invoke call returns", async () => {
    const status = { "src/index.ts": "M" };
    mocks.invoke.mockResolvedValue(status);
    await expect(readGitStatus("/repo")).resolves.toEqual(status);
  });

  it("invokes read_remote_git_status with the host when remoteHost is set", async () => {
    mocks.invoke.mockResolvedValue({});
    await readGitStatus("/repo", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_status", {
      folder: "/repo",
      host: "dev.example.com",
    });
  });
});

describe("useGitRepoInfo", () => {
  it("returns null and skips the fetch when folder is undefined", () => {
    const { result } = renderHook(() => useGitRepoInfo(undefined));
    expect(result.current).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("resolves the fetched GitRepoInfo", async () => {
    const info: GitRepoInfo = { isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] };
    mocks.invoke.mockResolvedValue(info);
    const { result } = renderHook(() => useGitRepoInfo("/repo"));
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toEqual(info));
  });

  it("re-fetches when folder changes", async () => {
    mocks.invoke.mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    const { result, rerender } = renderHook(({ folder }: { folder: string }) => useGitRepoInfo(folder), {
      initialProps: { folder: "/repo-a" },
    });
    await waitFor(() => expect(result.current?.branch).toBe("main"));

    mocks.invoke.mockResolvedValueOnce({ isRepo: true, branch: "feature-x", dirtyCount: 1, worktrees: [] });
    rerender({ folder: "/repo-b" });
    await waitFor(() => expect(result.current?.branch).toBe("feature-x"));
    expect(mocks.invoke).toHaveBeenLastCalledWith("read_git_repo_info", { folder: "/repo-b" });
  });

  it("stays null when the fetch rejects, instead of throwing", async () => {
    mocks.invoke.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useGitRepoInfo("/repo"));
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current).toBeNull();
  });
});
