import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { readGitCommitLog, readGitCommitDiff, COMMIT_LOG_PAGE_SIZE } from "./gitCommits";

describe("readGitCommitLog", () => {
  it("invokes read_git_commit_log with the page and default page size for a local workspace", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitCommitLog("/repo", 0);
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_commit_log", {
      folder: "/repo",
      page: 0,
      pageSize: COMMIT_LOG_PAGE_SIZE,
    });
  });

  it("invokes read_remote_git_commit_log with the host for a remote workspace", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitCommitLog("/repo", 2, "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_commit_log", {
      folder: "/repo",
      page: 2,
      pageSize: COMMIT_LOG_PAGE_SIZE,
      host: "dev.example.com",
    });
  });

  it("resolves the commit list the invoke call returns", async () => {
    const commits = [{ hash: "abc123", author: "Jane", date: "2024-01-01T00:00:00+00:00", message: "fix bug" }];
    mocks.invoke.mockResolvedValue(commits);
    const result = await readGitCommitLog("/repo", 0);
    expect(result).toEqual(commits);
  });
});

describe("readGitCommitDiff", () => {
  it("invokes read_git_commit_diff for a local workspace", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitCommitDiff("/repo", "abc123");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_commit_diff", { folder: "/repo", hash: "abc123" });
  });

  it("invokes read_remote_git_commit_diff with the host for a remote workspace", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitCommitDiff("/repo", "abc123", "dev.example.com");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_commit_diff", {
      folder: "/repo",
      hash: "abc123",
      host: "dev.example.com",
    });
  });
});
