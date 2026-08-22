import { describe, it, expect } from "vitest";
import { fuzzyMatch } from "./fuzzyMatch";

describe("fuzzyMatch", () => {
  it("returns a zero-score empty match when the query is empty", () => {
    expect(fuzzyMatch("claude-server", "")).toEqual({ score: 0, indices: [] });
  });

  it("returns a zero-score empty match when the query is only whitespace", () => {
    expect(fuzzyMatch("claude-server", "   ")).toEqual({ score: 0, indices: [] });
  });

  it("returns null when the query's characters don't appear in order", () => {
    expect(fuzzyMatch("claude-server", "srvc")).toBeNull();
  });

  it("returns null when a query character is missing entirely", () => {
    expect(fuzzyMatch("claude-server", "zzz")).toBeNull();
  });

  it("matches an abbreviation as a subsequence across word boundaries", () => {
    const result = fuzzyMatch("claude-server", "clsrv");
    expect(result).not.toBeNull();
    expect(result!.indices).toEqual([0, 1, 7, 9, 10]);
  });

  it("matches case-insensitively", () => {
    const result = fuzzyMatch("Claude Server", "CS");
    expect(result).not.toBeNull();
    expect(result!.indices).toEqual([0, 7]);
  });

  it("scores a prefix match higher than a match starting mid-string", () => {
    const prefix = fuzzyMatch("server", "se")!;
    const mid = fuzzyMatch("observer", "se")!;
    expect(prefix.score).toBeGreaterThan(mid.score);
  });

  it("scores a word-boundary match higher than a match starting mid-word", () => {
    const boundary = fuzzyMatch("claude-server", "s")!;
    const midWord = fuzzyMatch("classroom", "s")!;
    expect(boundary.score).toBeGreaterThan(midWord.score);
  });

  it("treats a camelCase capital as a word boundary", () => {
    const boundary = fuzzyMatch("claudeServer", "S")!;
    const midWord = fuzzyMatch("classroom", "s")!;
    expect(boundary.score).toBeGreaterThan(midWord.score);
  });

  it("prefers a later word-boundary occurrence over an earlier mid-word one when the rest of the query still matches", () => {
    const result = fuzzyMatch("classroom server", "cs")!;
    expect(result.indices).toEqual([0, 10]);
  });

  it("falls back to the earlier mid-word occurrence when no later boundary leaves room for the rest of the query, then keeps matching contiguous", () => {
    const result = fuzzyMatch("classroom server", "css")!;
    expect(result.indices).toEqual([0, 3, 4]);
  });

  it("keeps a literal prefix/substring match contiguous instead of jumping to a later word-boundary occurrence", () => {
    const result = fuzzyMatch("pane app", "pa")!;
    expect(result.indices).toEqual([0, 1]);
  });

  it("keeps a literal prefix match's indices contiguous rather than jumping to a scattered word-boundary occurrence", () => {
    const result = fuzzyMatch("app", "ap")!;
    expect(result.indices).toEqual([0, 1]);
  });

  it("scores consecutive matched characters higher than scattered ones", () => {
    const consecutive = fuzzyMatch("abcdef", "ab")!;
    const scattered = fuzzyMatch("axxbxxx", "ab")!;
    expect(consecutive.score).toBeGreaterThan(scattered.score);
  });

  it("returns the full-length index list for an exact match", () => {
    const result = fuzzyMatch("Alpha", "Alpha")!;
    expect(result.indices).toEqual([0, 1, 2, 3, 4]);
  });
});
