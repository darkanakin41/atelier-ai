import { describe, it, expect } from "vitest";
import { computeIntraLineDiff, changedRanges, pairChangedLines } from "./diffLineDiff";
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

describe("pairChangedLines and changedRanges", () => {
  function line(origin: DiffLine["origin"], content: string): DiffLine {
    return { origin, content, oldLineno: null, newLineno: null };
  }

  it("marks each side of a genuinely paired removed/added line", () => {
    const removed1 = line("-", "const x = 1;");
    const removed2 = line("-", "hello world");
    const added1 = line("+", "const x = 234;");
    const added2 = line("+", "hello");
    const pairs = pairChangedLines([removed1, removed2, added1, added2]);
    expect(changedRanges(removed1, pairs.get(removed1))).toEqual([[10, 11]]);
    expect(changedRanges(added1, pairs.get(added1))).toEqual([[10, 13]]);
    expect(changedRanges(removed2, pairs.get(removed2))).toEqual([[5, 11]]);
    expect(changedRanges(added2, pairs.get(added2))).toEqual([]);
  });

  it("leaves unpaired and context lines unmarked", () => {
    const ctx = line(" ", "unchanged");
    const removedOnly = line("-", "gone");
    const pairs = pairChangedLines([ctx, removedOnly]);
    expect(pairs.size).toBe(0);
    expect(changedRanges(removedOnly, undefined)).toEqual([]);
  });
});
