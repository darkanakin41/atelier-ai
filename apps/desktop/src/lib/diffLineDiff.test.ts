import { describe, it, expect } from "vitest";
import { computeIntraLineDiff, computeDiffRanges } from "./diffLineDiff";
import type { DiffLine } from "@/lib/gitDiff";

describe("computeIntraLineDiff", () => {
  it("returns empty ranges for identical strings", () => {
    expect(computeIntraLineDiff("same line", "same line")).toEqual({ oldRanges: [], newRanges: [] });
  });

  it("marks only the changed middle when a single word differs", () => {
    const result = computeIntraLineDiff("const x = old_value;", "const x = new_value;");
    expect(result.oldRanges).toEqual([[10, 13]]);
    expect(result.newRanges).toEqual([[10, 13]]);
    expect("const x = old_value;".slice(...result.oldRanges[0])).toBe("old");
    expect("const x = new_value;".slice(...result.newRanges[0])).toBe("new");
  });

  it("marks an appended suffix as new-only with no old range", () => {
    const result = computeIntraLineDiff("hello", "hello world");
    expect(result.oldRanges).toEqual([]);
    expect(result.newRanges).toEqual([[5, 11]]);
  });

  it("marks a removed prefix as old-only with no new range", () => {
    const result = computeIntraLineDiff("prefix hello", "hello");
    expect(result.oldRanges).toEqual([[0, 7]]);
    expect(result.newRanges).toEqual([]);
  });

  it("treats completely different strings as fully changed", () => {
    const result = computeIntraLineDiff("abc", "xyz");
    expect(result.oldRanges).toEqual([[0, 3]]);
    expect(result.newRanges).toEqual([[0, 3]]);
  });

  it("falls back to a single full-range mark for very long differing lines", () => {
    const oldLine = "a".repeat(500);
    const newLine = "b".repeat(500);
    const result = computeIntraLineDiff(oldLine, newLine);
    expect(result.oldRanges).toEqual([[0, 500]]);
    expect(result.newRanges).toEqual([[0, 500]]);
  });

  it("handles empty strings on either side", () => {
    expect(computeIntraLineDiff("", "")).toEqual({ oldRanges: [], newRanges: [] });
    expect(computeIntraLineDiff("", "new")).toEqual({ oldRanges: [], newRanges: [[0, 3]] });
    expect(computeIntraLineDiff("old", "")).toEqual({ oldRanges: [[0, 3]], newRanges: [] });
  });

  it("marks multiple disjoint changed ranges when edits are separated by matching text", () => {
    const result = computeIntraLineDiff("a1b2c3", "a9b2c7");
    expect(result.oldRanges).toEqual([[1, 2], [5, 6]]);
    expect(result.newRanges).toEqual([[1, 2], [5, 6]]);
  });

  it("falls back to a single full-mid range when only the old side's trimmed middle is too long", () => {
    const oldLine = `prefix-${"a".repeat(300)}-suffix`;
    const newLine = "prefix--suffix";
    const result = computeIntraLineDiff(oldLine, newLine);
    expect(result.oldRanges).toEqual([[7, oldLine.length - 7]]);
    expect(result.newRanges).toEqual([]);
  });
});

describe("computeDiffRanges", () => {
  function line(origin: DiffLine["origin"], content: string): DiffLine {
    return { origin, content, oldLineno: null, newLineno: null };
  }

  it("computes ranges for each genuinely paired removed/added line", () => {
    const removed1 = line("-", "const x = old_value;");
    const added1 = line("+", "const x = new_value;");
    const removed2 = line("-", "foo");
    const added2 = line("+", "bar");
    const ranges = computeDiffRanges([removed1, added1, removed2, added2]);
    expect(ranges.get(removed1)).toEqual([[10, 13]]);
    expect(ranges.get(added1)).toEqual([[10, 13]]);
    expect(ranges.get(removed2)).toEqual([[0, 3]]);
    expect(ranges.get(added2)).toEqual([[0, 3]]);
  });

  it("does not include unpaired lines or context lines", () => {
    const ctx = line(" ", "unchanged");
    const removedOnly = line("-", "gone");
    const ranges = computeDiffRanges([ctx, removedOnly]);
    expect(ranges.has(ctx)).toBe(false);
    expect(ranges.has(removedOnly)).toBe(false);
  });
});
