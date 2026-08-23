import { describe, it, expect } from "vitest";
import { buildDiffRows } from "./diffRows";
import type { DiffHunk } from "@/lib/gitDiff";

const hunkA: DiffHunk = {
  header: "@@ -1,2 +1,2 @@",
  lines: [
    { origin: " ", content: "ctx", oldLineno: 1, newLineno: 1 },
    { origin: "-", content: "old", oldLineno: 2, newLineno: null },
    { origin: "+", content: "new", oldLineno: null, newLineno: 2 },
  ],
};

const hunkB: DiffHunk = {
  header: "@@ -10,1 +10,2 @@",
  lines: [{ origin: "+", content: "added", oldLineno: null, newLineno: 11 }],
};

describe("buildDiffRows", () => {
  it("returns an empty row list for no hunks", () => {
    expect(buildDiffRows([], "unified")).toEqual([]);
  });

  it("emits a hunk-header row followed by one unified-line row per line, across every hunk", () => {
    const rows = buildDiffRows([hunkA, hunkB], "unified");
    expect(rows).toEqual([
      { kind: "hunk-header", header: hunkA.header },
      { kind: "unified-line", line: hunkA.lines[0] },
      { kind: "unified-line", line: hunkA.lines[1] },
      { kind: "unified-line", line: hunkA.lines[2] },
      { kind: "hunk-header", header: hunkB.header },
      { kind: "unified-line", line: hunkB.lines[0] },
    ]);
  });

  it("emits a hunk-header row followed by split-row entries pairing removed/added lines, across every hunk", () => {
    const rows = buildDiffRows([hunkA, hunkB], "split");
    expect(rows).toEqual([
      { kind: "hunk-header", header: hunkA.header },
      { kind: "split-row", left: hunkA.lines[0], right: hunkA.lines[0] },
      { kind: "split-row", left: hunkA.lines[1], right: hunkA.lines[2] },
      { kind: "hunk-header", header: hunkB.header },
      { kind: "split-row", left: null, right: hunkB.lines[0] },
    ]);
  });

  it("pads the shorter side of an uneven change segment with a null cell in split mode", () => {
    const unevenHunk: DiffHunk = {
      header: "@@ -1,1 +1,2 @@",
      lines: [
        { origin: "-", content: "removed", oldLineno: 1, newLineno: null },
        { origin: "+", content: "added1", oldLineno: null, newLineno: 1 },
        { origin: "+", content: "added2", oldLineno: null, newLineno: 2 },
      ],
    };
    const rows = buildDiffRows([unevenHunk], "split");
    expect(rows).toEqual([
      { kind: "hunk-header", header: unevenHunk.header },
      { kind: "split-row", left: unevenHunk.lines[0], right: unevenHunk.lines[1] },
      { kind: "split-row", left: null, right: unevenHunk.lines[2] },
    ]);
  });
});
