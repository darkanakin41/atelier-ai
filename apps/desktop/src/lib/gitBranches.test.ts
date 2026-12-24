import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { listGitBranches, checkoutGitBranch, readCurrentGitBranch } from "./gitBranches";

describe("listGitBranches", () => {
  it("invokes list_git_branches for a local workspace", async () => {
    mocks.invoke.mockResolvedValue([]);
    await listGitBranches("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("list_git_branches", { folder: "/repo" });
  });

  it("invokes list_remote_git_branches with the host for a remote workspace", async () => {
    mocks.invoke.mockResolvedValue([]);
    await listGitBranches("/repo", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("list_remote_git_branches", {
      folder: "/repo",
      host: "dev.example.com",
    });
  });

  it("resolves the branch list the invoke call returns", async () => {
    const branches = [{ name: "main", isRemote: false, isCurrent: true }];
    mocks.invoke.mockResolvedValue(branches);
    const result = await listGitBranches("/repo");
    expect(result).toEqual(branches);
  });
});

describe("readCurrentGitBranch", () => {
  it("resolves the checked out branch, or null when there is none", async () => {
    const main = { name: "main", isRemote: false, isCurrent: false };
    mocks.invoke.mockResolvedValue([main, { name: "feature", isRemote: false, isCurrent: true }]);
    await expect(readCurrentGitBranch("/repo")).resolves.toBe("feature");
    mocks.invoke.mockResolvedValue([main]);
    await expect(readCurrentGitBranch("/repo")).resolves.toBeNull();
  });
});

describe("checkoutGitBranch", () => {
  it("invokes checkout_git_branch for a local workspace", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await checkoutGitBranch("/repo", "feature");
    expect(mocks.invoke).toHaveBeenCalledWith("checkout_git_branch", { folder: "/repo", branch: "feature" });
  });

  it("invokes checkout_remote_git_branch with the host for a remote workspace", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await checkoutGitBranch("/repo", "feature", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("checkout_remote_git_branch", {
      folder: "/repo",
      branch: "feature",
      host: "dev.example.com",
    });
  });
});
