import { describe, it, expect } from "vitest";
import { findMatches } from "./codeSearch";

describe("findMatches", () => {
  it("returns each matching line and the matched character range", () => {
    expect(findMatches(["foo", "bar", "foobar"], "foo")).toEqual([
      { line: 0, start: 0, end: 3 },
      { line: 2, start: 0, end: 3 },
    ]);
  });

  it("returns every occurrence within a single line as separate matches", () => {
    expect(findMatches(["foo foo"], "foo")).toEqual([
      { line: 0, start: 0, end: 3 },
      { line: 0, start: 4, end: 7 },
    ]);
  });

  it("is case-insensitive by default", () => {
    expect(findMatches(["Hello World"], "world")).toEqual([{ line: 0, start: 6, end: 11 }]);
  });

  it("respects the caseSensitive option", () => {
    expect(findMatches(["Hello World"], "world", { caseSensitive: true })).toEqual([]);
    expect(findMatches(["Hello World"], "World", { caseSensitive: true })).toEqual([
      { line: 0, start: 6, end: 11 },
    ]);
  });

  it("treats the query as a literal string by default, escaping regex metacharacters", () => {
    expect(findMatches(["a.b", "acb"], ".b")).toEqual([{ line: 0, start: 1, end: 3 }]);
  });

  it("treats the query as a regex when the regex option is set", () => {
    expect(findMatches(["a1b", "a2b", "acb"], "a\\db", { regex: true })).toEqual([
      { line: 0, start: 0, end: 3 },
      { line: 1, start: 0, end: 3 },
    ]);
  });

  it("returns an empty array for an invalid regex instead of throwing", () => {
    expect(findMatches(["foo"], "(", { regex: true })).toEqual([]);
  });

  it("does not loop forever on a regex that can match an empty string", () => {
    expect(findMatches(["foo"], "x*", { regex: true })).toEqual([]);
  });

  it("returns an empty array for an empty query", () => {
    expect(findMatches(["foo", "bar"], "")).toEqual([]);
  });

  it("returns an empty array when nothing matches", () => {
    expect(findMatches(["foo", "bar"], "baz")).toEqual([]);
  });

  it("returns an empty array for an empty lines list", () => {
    expect(findMatches([], "foo")).toEqual([]);
  });

  // findMatches itself has no length cap or timeout — a pathological regex
  // (e.g. `(a+)+$`) can still take arbitrarily long here. Bounding that is
  // CodeViewer's responsibility via useCodeSearchMatches, which runs this
  // function in a terminable worker with a deadline (#412) rather than
  // trying to make findMatches itself safe to call with untrusted patterns.
  it("finds a regex match on a very long line — no length cap at this layer", () => {
    const line = "NEEDLE" + "a".repeat(2000);
    expect(findMatches([line], "NEEDLE", { regex: true })).toEqual([{ line: 0, start: 0, end: 6 }]);
  });
});
