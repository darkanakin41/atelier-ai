import { describe, it, expect } from "vitest";
import { findMatchingLines } from "./codeSearch";

describe("findMatchingLines", () => {
  it("returns the indices of lines containing the query", () => {
    expect(findMatchingLines(["foo", "bar", "foobar"], "foo")).toEqual([0, 2]);
  });

  it("is case-insensitive", () => {
    expect(findMatchingLines(["Hello World"], "world")).toEqual([0]);
  });

  it("returns an empty array for an empty query", () => {
    expect(findMatchingLines(["foo", "bar"], "")).toEqual([]);
  });

  it("returns an empty array when nothing matches", () => {
    expect(findMatchingLines(["foo", "bar"], "baz")).toEqual([]);
  });

  it("returns an empty array for an empty lines list", () => {
    expect(findMatchingLines([], "foo")).toEqual([]);
  });
});
