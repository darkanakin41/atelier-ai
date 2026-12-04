import { describe, expect, it } from "vitest";
import type { FileDiff, DiffLine } from "@/lib/gitDiff";
import { compareSummary, compareWorkspaceFiles, hasStatsDelta, summarizeDiffFile } from "./workspaceCompare";

function file(path: string, status: string, added: number, removed: number): FileDiff {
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
    hunks: lines.length > 0 ? [{ header: "@@ -1 +1 @@", lines }] : [],
  };
}

describe("summarizeDiffFile", () => {
  it("counts added and removed lines with computeDiffStat", () => {
    expect(summarizeDiffFile(file("a.ts", "M", 3, 2))).toEqual({
      path: "a.ts",
      status: "M",
      added: 3,
      removed: 2,
    });
  });

  it("reports zero stats for a file with no hunks", () => {
    expect(summarizeDiffFile(file("b.ts", "R", 0, 0))).toEqual({
      path: "b.ts",
      status: "R",
      added: 0,
      removed: 0,
    });
  });
});

describe("compareWorkspaceFiles", () => {
  it("returns empty groups for two empty diffs", () => {
    expect(compareWorkspaceFiles([], [])).toEqual({ both: [], leftOnly: [], rightOnly: [] });
  });

  it("puts paths present on both sides into both with per-side stats", () => {
    const result = compareWorkspaceFiles(
      [file("src/a.ts", "M", 4, 1)],
      [file("src/a.ts", "M", 2, 3)],
    );

    expect(result.both).toEqual([
      {
        path: "src/a.ts",
        left: { path: "src/a.ts", status: "M", added: 4, removed: 1 },
        right: { path: "src/a.ts", status: "M", added: 2, removed: 3 },
        delta: { added: -2, removed: 2 },
      },
    ]);
    expect(result.leftOnly).toEqual([]);
    expect(result.rightOnly).toEqual([]);
  });

  it("separates paths that only one side changed, sorted by path", () => {
    const result = compareWorkspaceFiles(
      [file("z.ts", "M", 1, 0), file("a.ts", "M", 2, 0)],
      [file("m.ts", "A", 0, 3)],
    );

    expect(result.both).toEqual([]);
    expect(result.leftOnly.map((entry) => entry.path)).toEqual(["a.ts", "z.ts"]);
    expect(result.rightOnly.map((entry) => entry.path)).toEqual(["m.ts"]);
    expect(result.leftOnly[0].left?.added).toBe(2);
    expect(result.leftOnly[0].right).toBeNull();
    expect(result.leftOnly[0].delta).toEqual({ added: -2, removed: 0 });
  });

  it("marks differing stats on shared files as a delta", () => {
    const result = compareWorkspaceFiles(
      [file("same.ts", "M", 5, 5), file("differs.ts", "M", 1, 2)],
      [file("same.ts", "M", 5, 5), file("differs.ts", "M", 4, 0)],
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

describe("compareSummary", () => {
  it("totals files, added, and removed for each side plus shared/changed counts", () => {
    const comparison = compareWorkspaceFiles(
      [file("shared.ts", "M", 1, 2), file("left.ts", "M", 3, 4)],
      [file("shared.ts", "M", 2, 1), file("right.ts", "A", 5, 0)],
    );

    expect(compareSummary(comparison)).toEqual({
      left: { files: 2, added: 4, removed: 6 },
      right: { files: 2, added: 7, removed: 1 },
      shared: 1,
      changed: 1,
    });
  });

  it("returns zeroed totals for an empty comparison", () => {
    expect(compareSummary(compareWorkspaceFiles([], []))).toEqual({
      left: { files: 0, added: 0, removed: 0 },
      right: { files: 0, added: 0, removed: 0 },
      shared: 0,
      changed: 0,
    });
  });
});
