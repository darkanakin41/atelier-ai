import { describe, it, expect } from "vitest";
import { groupHunkLines } from "./diffHunkGrouping";
import type { DiffLine } from "@/lib/gitDiff";

function line(origin: DiffLine["origin"], content: string): DiffLine {
  return { origin, content, oldLineno: null, newLineno: null };
}

describe("groupHunkLines", () => {
  it("returns a single context segment per unchanged line", () => {
    const lines = [line(" ", "a"), line(" ", "b")];
    expect(groupHunkLines(lines)).toEqual([
      { kind: "context", line: lines[0] },
      { kind: "context", line: lines[1] },
    ]);
  });

  it("groups a run of removed lines followed by a run of added lines into one change segment", () => {
    const removed = [line("-", "old1"), line("-", "old2")];
    const added = [line("+", "new1")];
    expect(groupHunkLines([...removed, ...added])).toEqual([{ kind: "change", removed, added }]);
  });

  it("splits separate change runs interleaved with context lines", () => {
    const ctx = line(" ", "ctx");
    const removed1 = [line("-", "a")];
    const added1 = [line("+", "b")];
    const removed2 = [line("-", "c")];
    const added2: DiffLine[] = [];
    const lines = [...removed1, ...added1, ctx, ...removed2, ...added2];
    expect(groupHunkLines(lines)).toEqual([
      { kind: "change", removed: removed1, added: added1 },
      { kind: "context", line: ctx },
      { kind: "change", removed: removed2, added: added2 },
    ]);
  });

  it("returns an empty array for no lines", () => {
    expect(groupHunkLines([])).toEqual([]);
  });

  it("handles an add-only change segment with no removed lines", () => {
    const added = [line("+", "new")];
    expect(groupHunkLines(added)).toEqual([{ kind: "change", removed: [], added }]);
  });
});
