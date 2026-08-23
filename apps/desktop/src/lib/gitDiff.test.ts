import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { computeDiffStat, readGitDiff, readRemoteGitDiff, type FileDiff } from "./gitDiff";

describe("gitDiff", () => {
  it("readGitDiff invokes read_git_diff with the folder and default 'all' scope", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitDiff("/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_diff", { folder: "/repo", scope: "all" });
  });

  it("readGitDiff passes an explicit scope through", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitDiff("/repo", "staged");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_diff", { folder: "/repo", scope: "staged" });
  });

  it("readRemoteGitDiff invokes read_remote_git_diff with host, folder, and default 'all' scope", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readRemoteGitDiff("box1", "/repo");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_diff", { host: "box1", folder: "/repo", scope: "all" });
  });

  it("readRemoteGitDiff passes an explicit scope through", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readRemoteGitDiff("box1", "/repo", "unstaged");
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_diff", {
      host: "box1",
      folder: "/repo",
      scope: "unstaged",
    });
  });

  it("resolves the FileDiff[] the invoke call returns", async () => {
    const files = [{ path: "a.txt", status: "M", hunks: [] }];
    mocks.invoke.mockResolvedValue(files);
    const result = await readGitDiff("/repo");
    expect(result).toEqual(files);
  });
});

describe("computeDiffStat", () => {
  it("counts added and removed lines across all hunks", () => {
    const file: FileDiff = {
      path: "a.txt",
      status: "M",
      hunks: [
        {
          header: "@@ -1,3 +1,3 @@",
          lines: [
            { origin: " ", content: "ctx", oldLineno: 1, newLineno: 1 },
            { origin: "-", content: "old1", oldLineno: 2, newLineno: null },
            { origin: "-", content: "old2", oldLineno: 3, newLineno: null },
            { origin: "+", content: "new1", oldLineno: null, newLineno: 2 },
          ],
        },
        {
          header: "@@ -10,1 +10,2 @@",
          lines: [{ origin: "+", content: "new2", oldLineno: null, newLineno: 11 }],
        },
      ],
    };
    expect(computeDiffStat(file)).toEqual({ added: 2, removed: 2 });
  });

  it("returns zero/zero for a file with no hunks (rename only)", () => {
    const file: FileDiff = { path: "renamed.txt", status: "R", hunks: [] };
    expect(computeDiffStat(file)).toEqual({ added: 0, removed: 0 });
  });

  it("ignores context lines", () => {
    const file: FileDiff = {
      path: "a.txt",
      status: "M",
      hunks: [
        {
          header: "@@ -1,1 +1,1 @@",
          lines: [{ origin: " ", content: "unchanged", oldLineno: 1, newLineno: 1 }],
        },
      ],
    };
    expect(computeDiffStat(file)).toEqual({ added: 0, removed: 0 });
  });
});
