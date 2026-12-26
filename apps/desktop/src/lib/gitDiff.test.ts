import { describe, it, expect, vi } from "vitest";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import {
  computeDiffStat,
  formatAdded,
  sumDiffStats,
  readGitDiff,
  readRemoteGitDiff,
  reuseUnchangedFiles,
  stageGitFile,
  unstageGitFile,
  stageRemoteGitFile,
  unstageRemoteGitFile,
  commitGitChanges,
  commitRemoteGitChanges,
  stageAllGitChanges,
  unstageAllGitChanges,
  discardGitFile,
  stageStateOf,
  stageActionOf,
  type FileDiff,
  type GitDiff,
} from "./gitDiff";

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

  it("passes a base commit to both commands", async () => {
    mocks.invoke.mockResolvedValue([]);
    await readGitDiff("/repo", "all", "abc");
    await readRemoteGitDiff("box1", "/repo", "all", "abc");
    expect(mocks.invoke).toHaveBeenCalledWith("read_git_diff", { folder: "/repo", scope: "all", base: "abc" });
    expect(mocks.invoke).toHaveBeenCalledWith("read_remote_git_diff", { host: "box1", folder: "/repo", scope: "all", base: "abc" });
  });

  it("resolves the files the invoke call returns", async () => {
    const files = [{ path: "a.txt", status: "M", hunks: [], staged: false }];
    mocks.invoke.mockResolvedValue({ files, untrackedError: null });
    const result = await readGitDiff("/repo");
    expect(result).toEqual(files);
    expect(result.untrackedError).toBeUndefined();
  });

  it("keeps why the untracked files are incomplete beside the files", async () => {
    mocks.invoke.mockResolvedValue({ files: [], untrackedError: "bash: not found" });
    const result = await readRemoteGitDiff("box1", "/repo");
    expect(result).toHaveLength(0);
    expect(result.untrackedError).toBe("bash: not found");
  });

  it("stageGitFile invokes stage_git_file with the folder and path", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await stageGitFile("/repo", "src/a.ts");
    expect(mocks.invoke).toHaveBeenCalledWith("stage_git_file", { folder: "/repo", path: "src/a.ts" });
  });

  it("unstageGitFile invokes unstage_git_file with the folder and path", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await unstageGitFile("/repo", "src/a.ts");
    expect(mocks.invoke).toHaveBeenCalledWith("unstage_git_file", { folder: "/repo", path: "src/a.ts" });
  });

  it("stageRemoteGitFile invokes stage_remote_git_file with host, folder, and path", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await stageRemoteGitFile("box1", "/repo", "src/a.ts");
    expect(mocks.invoke).toHaveBeenCalledWith("stage_remote_git_file", { host: "box1", folder: "/repo", path: "src/a.ts" });
  });

  it("unstageRemoteGitFile invokes unstage_remote_git_file with host, folder, and path", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await unstageRemoteGitFile("box1", "/repo", "src/a.ts");
    expect(mocks.invoke).toHaveBeenCalledWith("unstage_remote_git_file", {
      host: "box1",
      folder: "/repo",
      path: "src/a.ts",
    });
  });

  it("commitGitChanges invokes commit_git_changes with the folder and summary, and a null body when omitted", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await commitGitChanges("/repo", "Fix bug");
    expect(mocks.invoke).toHaveBeenCalledWith("commit_git_changes", { folder: "/repo", summary: "Fix bug", body: null });
  });

  it("commitGitChanges passes an explicit body through", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await commitGitChanges("/repo", "Fix bug", "More detail");
    expect(mocks.invoke).toHaveBeenCalledWith("commit_git_changes", {
      folder: "/repo",
      summary: "Fix bug",
      body: "More detail",
    });
  });

  it("commitRemoteGitChanges invokes commit_remote_git_changes with host, folder, and summary, and a null body when omitted", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await commitRemoteGitChanges("box1", "/repo", "Fix bug");
    expect(mocks.invoke).toHaveBeenCalledWith("commit_remote_git_changes", {
      host: "box1",
      folder: "/repo",
      summary: "Fix bug",
      body: null,
    });
  });

  it("commitRemoteGitChanges passes an explicit body through", async () => {
    mocks.invoke.mockResolvedValue(undefined);
    await commitRemoteGitChanges("box1", "/repo", "Fix bug", "More detail");
    expect(mocks.invoke).toHaveBeenCalledWith("commit_remote_git_changes", {
      host: "box1",
      folder: "/repo",
      summary: "Fix bug",
      body: "More detail",
    });
  });
});

describe("whole-tree git actions", () => {
  it.each([
    ["stageAllGitChanges", () => stageAllGitChanges("/repo"), "stage_all_git_changes", { folder: "/repo" }],
    ["stageAllGitChanges (remote)", () => stageAllGitChanges("/repo", "box1"), "stage_all_remote_git_changes", { folder: "/repo", host: "box1" }],
    ["unstageAllGitChanges", () => unstageAllGitChanges("/repo"), "unstage_all_git_changes", { folder: "/repo" }],
    ["unstageAllGitChanges (remote)", () => unstageAllGitChanges("/repo", "box1"), "unstage_all_remote_git_changes", { folder: "/repo", host: "box1" }],
    ["discardGitFile", () => discardGitFile("/repo", "a.ts"), "discard_git_file", { folder: "/repo", path: "a.ts" }],
    ["discardGitFile (remote)", () => discardGitFile("/repo", "a.ts", "box1"), "discard_remote_git_file", { folder: "/repo", path: "a.ts", host: "box1" }],
  ] as const)("%s invokes the matching command", async (_name, call, cmd, args) => {
    mocks.invoke.mockResolvedValue(undefined);
    await call();
    expect(mocks.invoke).toHaveBeenCalledWith(cmd, args);
  });
});

describe("computeDiffStat", () => {
  it("counts added and removed lines across all hunks", () => {
    const file: FileDiff = {
      path: "a.txt",
      status: "M",
      staged: false,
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
    const file: FileDiff = { path: "renamed.txt", status: "R", hunks: [], staged: false };
    expect(computeDiffStat(file)).toEqual({ added: 0, removed: 0 });
  });

  it("ignores context lines", () => {
    const file: FileDiff = {
      path: "a.txt",
      status: "M",
      staged: false,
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

describe("stage state and action", () => {
  const file = (staged: boolean, partlyStaged = false): FileDiff => ({ path: "a.ts", status: "M", hunks: [], staged, partlyStaged });

  it("tells staged, partly staged and unstaged files apart, whatever the scope forced on `staged`", () => {
    expect(stageStateOf(file(true))).toBe("staged");
    expect(stageStateOf(file(false))).toBe("unstaged");
    expect(stageStateOf(file(true, true))).toBe("partly-staged");
    expect(stageStateOf(file(false, true))).toBe("partly-staged");
  });

  it("toggles a file that is wholly staged or unstaged", () => {
    expect(stageActionOf(file(true), "all")).toBe("unstage");
    expect(stageActionOf(file(false), "all")).toBe("stage");
  });

  it("unstages a partly staged file only from the staged scope, and stages the rest elsewhere", () => {
    expect(stageActionOf(file(true, true), "staged")).toBe("unstage");
    expect(stageActionOf(file(true, true), "all")).toBe("stage-rest");
    expect(stageActionOf(file(false, true), "unstaged")).toBe("stage-rest");
  });
});

describe("computeDiffStat of a file shown in part", () => {
  it("counts every line of the file", () => {
    const line = { origin: "+" as const, content: "a", oldLineno: null, newLineno: 1 };
    const file: FileDiff = { path: "big.txt", status: "?", staged: false, truncatedFrom: 9000, hunks: [{ header: "@@ -0,0 +1,1 @@", lines: [line] }] };
    expect(computeDiffStat(file)).toEqual({ added: 9000, removed: 0 });
    expect(computeDiffStat({ ...file, truncatedFromAtLeast: true })).toEqual({ added: 9000, removed: 0, atLeast: true });
  });

  it("keeps a total open when one of its files was not counted", () => {
    const exact = { added: 1, removed: 2 };
    expect(formatAdded(sumDiffStats([exact, exact]))).toBe("+2");
    const open = sumDiffStats([exact, { added: 5, removed: 0, atLeast: true }]);
    expect(open).toEqual({ added: 6, removed: 2, atLeast: true });
    expect(formatAdded(open)).toBe("+6 or more");
  });
});

describe("reuseUnchangedFiles", () => {
  const file = (path: string, version?: string): FileDiff => ({ path, status: "M", staged: false, hunks: [], version });
  const previous: GitDiff = [file("a", "a1"), file("b", "b1")];

  it("returns the previous diff when nothing changed", () => {
    expect(reuseUnchangedFiles(previous, [file("a", "a1"), file("b", "b1")])).toBe(previous);
  });

  it("replaces only the file that changed", () => {
    const next = reuseUnchangedFiles(previous, [file("a", "a2"), file("b", "b1")]);
    expect(next).not.toBe(previous);
    expect(next[0].version).toBe("a2");
    expect(next[1]).toBe(previous[1]);
  });

  it.each([
    ["a file less", [file("a", "a1")]],
    ["another order", [file("b", "b1"), file("a", "a1")]],
    ["an error on the untracked files", Object.assign([file("a", "a1"), file("b", "b1")], { untrackedError: "locked" })],
  ])("returns a new diff for %s", (_, next: GitDiff) => {
    const result = reuseUnchangedFiles(previous, next);
    expect(result).not.toBe(previous);
    expect(result).toHaveLength(next.length);
    expect(result.untrackedError).toBe(next.untrackedError);
  });

  it("never reuses a file without a version", () => {
    const [next] = reuseUnchangedFiles([file("a")], [file("a")]);
    const again = [file("a")];
    expect(reuseUnchangedFiles([next], again)[0]).toBe(again[0]);
  });
});
