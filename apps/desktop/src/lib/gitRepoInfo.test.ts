import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readGitRepoInfo, readGitStatus, repoPathToFolderPath, type GitRepoInfo } from "./gitRepoInfo";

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
      repoPrefix: "packages/app/",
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

describe("repoPathToFolderPath", () => {
  it("returns the path unchanged when the folder is the repo root", () => {
    expect(repoPathToFolderPath("src/a.ts", "")).toBe("src/a.ts");
  });

  it("strips the folder's prefix from a path inside it", () => {
    expect(repoPathToFolderPath("packages/app/src/a.ts", "packages/app/")).toBe("src/a.ts");
  });

  it("climbs out of the folder for a path elsewhere in the repo", () => {
    expect(repoPathToFolderPath("README.md", "packages/app/")).toBe("../../README.md");
  });

  it("does not treat a sibling sharing the prefix's leading characters as inside the folder", () => {
    expect(repoPathToFolderPath("packages/application/a.ts", "packages/app/")).toBe("../../packages/application/a.ts");
  });
});
