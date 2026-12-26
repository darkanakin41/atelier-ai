import { describe, expect, it } from "vitest";
import type { FileDiff, DiffLine } from "@/lib/gitDiff";
import { compareSummary, compareWorkspaceFiles, hasStatsDelta, summarizeDiffFile, type CompareFile } from "./workspaceCompare";

function file(path: string, status: string, added: number, removed: number, contentId?: string | null): FileDiff {
  const lines: DiffLine[] = [
    ...Array.from({ length: added }, (_, i) => ({
      origin: "+" as const,
      content: `added ${i}`,
      oldLineno: null,
      newLineno: i + 1,
    })),
    ...Array.from({ length: removed }, (_, i) => ({
      origin: "-" as const,
      content: `removed ${i}`,
      oldLineno: i + 1,
      newLineno: null,
    })),
  ];
  return {
    path,
    status,
    staged: false,
    contentId,
    hunks: lines.length > 0 ? [{ header: "@@ -1 +1 @@", lines }] : [],
  };
}

function row(...args: Parameters<typeof file>): CompareFile {
  return summarizeDiffFile(file(...args));
}

describe("summarizeDiffFile", () => {
  it("counts added and removed lines with computeDiffStat", () => {
    expect(summarizeDiffFile(file("a.ts", "M", 3, 2, "abc"))).toEqual({
      path: "a.ts",
      status: "M",
      added: 3,
      removed: 2,
      contentId: "abc",
    });
  });

  it("reports zero stats and no content for a file with no hunks", () => {
    expect(summarizeDiffFile(file("b.ts", "R", 0, 0))).toEqual({
      path: "b.ts",
      status: "R",
      added: 0,
      removed: 0,
      contentId: null,
    });
  });
});

const NO_RENAMES = new Map<string, string>();

describe("compareWorkspaceFiles", () => {
  it("returns empty groups for two empty diffs", () => {
    expect(compareWorkspaceFiles([], [], NO_RENAMES)).toEqual({ both: [], leftOnly: [], rightOnly: [] });
  });

  it("puts paths present on both sides into both with per-side stats", () => {
    const result = compareWorkspaceFiles(
      [row("src/a.ts", "M", 4, 1)],
      [row("src/a.ts", "M", 2, 3)],
      NO_RENAMES,
    );

    expect(result.both).toEqual([
      {
        path: "src/a.ts",
        left: { path: "src/a.ts", status: "M", added: 4, removed: 1, contentId: null },
        right: { path: "src/a.ts", status: "M", added: 2, removed: 3, contentId: null },
        delta: { added: -2, removed: 2 },
        match: "unknown",
      },
    ]);
    expect(result.leftOnly).toEqual([]);
    expect(result.rightOnly).toEqual([]);
  });

  it("separates paths that only one side changed, sorted by path", () => {
    const result = compareWorkspaceFiles(
      [row("z.ts", "M", 1, 0), row("a.ts", "M", 2, 0)],
      [row("m.ts", "A", 0, 3)],
      NO_RENAMES,
    );

    expect(result.both).toEqual([]);
    expect(result.leftOnly.map((entry) => entry.path)).toEqual(["a.ts", "z.ts"]);
    expect(result.rightOnly.map((entry) => entry.path)).toEqual(["m.ts"]);
    expect(result.leftOnly[0].left?.added).toBe(2);
    expect(result.leftOnly[0].right).toBeNull();
    expect(result.leftOnly[0].match).toBeNull();
    expect(result.leftOnly[0].delta).toEqual({ added: -2, removed: 0 });
  });

  it("marks differing stats on shared files as a delta", () => {
    const result = compareWorkspaceFiles(
      [row("same.ts", "M", 5, 5), row("differs.ts", "M", 1, 2)],
      [row("same.ts", "M", 5, 5), row("differs.ts", "M", 4, 0)],
      NO_RENAMES,
    );

    expect(result.both.find((entry) => entry.path === "same.ts")).toMatchObject({
      delta: { added: 0, removed: 0 },
    });
    expect(result.both.find((entry) => entry.path === "differs.ts")).toMatchObject({
      delta: { added: 3, removed: -2 },
    });
    expect(result.both.filter(hasStatsDelta).map((entry) => entry.path)).toEqual(["differs.ts"]);
  });
});

describe("compareWorkspaceFiles match", () => {
  function matchOf(left: CompareFile, right: CompareFile) {
    return compareWorkspaceFiles([left], [right], NO_RENAMES).both[0].match;
  }

  it("tells apart two changes with the same line counts", () => {
    expect(matchOf(row("a.ts", "M", 12, 4, "aaa"), row("a.ts", "M", 12, 4, "bbb"))).toBe("different");
  });

  it("recognises the same content reached through different changes", () => {
    expect(matchOf(row("a.ts", "M", 1, 0, "aaa"), row("a.ts", "?", 9, 0, "aaa"))).toBe("identical");
  });

  it("claims nothing when the content of either side is not known", () => {
    expect(matchOf(row("a.png", "M", 0, 0, null), row("a.png", "M", 0, 0, null))).toBe("unknown");
    expect(matchOf(row("a.ts", "M", 1, 0, "aaa"), row("a.ts", "M", 1, 0))).toBe("unknown");
  });
});

describe("compareSummary", () => {
  it("totals files, added, and removed for each side plus match counts", () => {
    const comparison = compareWorkspaceFiles(
      [row("shared.ts", "M", 1, 2, "a"), row("same.ts", "M", 1, 0, "s"), row("big.ts", "?", 1, 0), row("left.ts", "M", 3, 4)],
      [row("shared.ts", "M", 2, 1, "b"), row("same.ts", "M", 1, 0, "s"), row("big.ts", "?", 1, 0), row("right.ts", "A", 5, 0)],
      NO_RENAMES,
    );

    expect(compareSummary(comparison)).toEqual({
      left: { files: 4, added: 6, removed: 6 },
      right: { files: 4, added: 9, removed: 1 },
      shared: 3,
      identical: 1,
      different: 1,
      unknown: 1,
    });
  });

  it("returns zeroed totals for an empty comparison", () => {
    expect(compareSummary(compareWorkspaceFiles([], [], NO_RENAMES))).toEqual({
      left: { files: 0, added: 0, removed: 0 },
      right: { files: 0, added: 0, removed: 0 },
      shared: 0,
      identical: 0,
      different: 0,
      unknown: 0,
    });
  });
});

describe("compareWorkspaceFiles with renamed files", () => {
  const row = (path: string) => ({ path, status: "M", added: 1, removed: 0, contentId: null });

  it("pairs the two paths of one file", () => {
    const { both, leftOnly, rightOnly } = compareWorkspaceFiles([row("old.ts")], [row("new.ts")], new Map([["old.ts", "new.ts"]]));
    expect(both).toMatchObject([{ path: "old.ts", left: { path: "old.ts" }, right: { path: "new.ts" } }]);
    expect([...leftOnly, ...rightOnly]).toEqual([]);
  });

  it("prefers the file that has the same path on both sides", () => {
    const { both, leftOnly } = compareWorkspaceFiles([row("old.ts"), row("new.ts")], [row("new.ts")], new Map([["old.ts", "new.ts"]]));
    expect(both.map((file) => file.right?.path)).toEqual(["new.ts"]);
    expect(leftOnly.map((file) => file.path)).toEqual(["old.ts"]);
  });
});
