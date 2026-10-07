import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readGitRepoInfo, readGitStatus, diffPathToFilePath, repoPrefixDepth, type GitRepoInfo } from "./gitRepoInfo";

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

describe("diffPathToFilePath", () => {
  it("joins the path onto the folder when the folder is the repo root", () => {
    expect(diffPathToFilePath("/repo", "src/a.ts", "")).toBe("/repo/src/a.ts");
  });

  it("stops climbing once the folder has no separator left instead of chopping characters", () => {
    expect(diffPathToFilePath("C:", "README.md", "a/b/")).toBe("C:/README.md");
  });

  it("strips the folder's prefix from a path inside it", () => {
    expect(diffPathToFilePath("/repo/packages/app/", "packages/app/src/a.ts", "packages/app/")).toBe("/repo/packages/app/src/a.ts");
  });

  it("resolves a path elsewhere in the repo against the repo root, without '..' segments", () => {
    expect(diffPathToFilePath("/repo/packages/app", "README.md", "packages/app/")).toBe("/repo/README.md");
  });

  it("trims Windows-separated folder segments too", () => {
    expect(diffPathToFilePath("C:\\repo\\packages\\app", "README.md", "packages/app/")).toBe("C:\\repo/README.md");
  });

  it("does not treat a sibling sharing the prefix's leading characters as inside the folder", () => {
    expect(diffPathToFilePath("/repo/packages/app", "packages/application/a.ts", "packages/app/")).toBe("/repo/packages/application/a.ts");
  });
});

describe("repoPrefixDepth", () => {
  it("counts the prefix's folders, ignoring empty segments", () => {
    expect(repoPrefixDepth("")).toBe(0);
    expect(repoPrefixDepth("apps/web/")).toBe(2);
    expect(repoPrefixDepth("/a//b")).toBe(2);
  });
});
