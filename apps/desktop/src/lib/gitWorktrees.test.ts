import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { createGitWorktree, removeGitWorktree } from "./gitWorktrees";

describe("createGitWorktree", () => {
  it("invokes create_git_worktree for a local workspace", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await createGitWorktree("/repo", "../wt", "feature");
    expect(mocks.invoke).toHaveBeenCalledWith("create_git_worktree", {
      folder: "/repo",
      path: "../wt",
      branch: "feature",
    });
  });

  it("invokes create_remote_git_worktree with the host for a remote workspace", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await createGitWorktree("/repo", "../wt", "feature", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("create_remote_git_worktree", {
      folder: "/repo",
      path: "../wt",
      branch: "feature",
      host: "dev.example.com",
    });
  });
});

describe("removeGitWorktree", () => {
  it("invokes remove_git_worktree for a local workspace", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await removeGitWorktree("/repo", "/repo-wt");
    expect(mocks.invoke).toHaveBeenCalledWith("remove_git_worktree", { folder: "/repo", worktreePath: "/repo-wt" });
  });

  it("invokes remove_remote_git_worktree with the host for a remote workspace", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await removeGitWorktree("/repo", "/repo-wt", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("remove_remote_git_worktree", {
      folder: "/repo",
      worktreePath: "/repo-wt",
      host: "dev.example.com",
    });
  });
});
