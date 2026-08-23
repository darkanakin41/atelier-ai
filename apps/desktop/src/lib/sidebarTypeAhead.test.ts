import { describe, it, expect } from "vitest";
import { findTypeAheadIndex } from "./sidebarTypeAhead";

describe("findTypeAheadIndex", () => {
  const names = ["Alpha", "Beta", "Gamma", "Beetle"];

  it("finds the next match after the current index", () => {
    expect(findTypeAheadIndex(names, 0, "b")).toBe(1);
  });

  it("skips the immediately-next match to find a later one starting from a match", () => {
    expect(findTypeAheadIndex(names, 1, "b")).toBe(3);
  });

  it("wraps around to the start when no later match exists", () => {
    expect(findTypeAheadIndex(names, 3, "a")).toBe(0);
  });

  it("is case-insensitive", () => {
    expect(findTypeAheadIndex(names, 0, "B")).toBe(1);
  });

  it("returns -1 when nothing matches", () => {
    expect(findTypeAheadIndex(names, 0, "z")).toBe(-1);
  });

  it("returns -1 for an empty query", () => {
    expect(findTypeAheadIndex(names, 0, "")).toBe(-1);
  });

  it("returns -1 for an empty names list", () => {
    expect(findTypeAheadIndex([], -1, "a")).toBe(-1);
  });

  it("handles currentIndex of -1 (no row focused yet) by starting from the first row", () => {
    expect(findTypeAheadIndex(names, -1, "g")).toBe(2);
  });

  it("matches a multi-character buffer against a longer prefix", () => {
    expect(findTypeAheadIndex(names, 0, "be")).toBe(1);
  });

  it("can land back on the current index when it is the only match", () => {
    expect(findTypeAheadIndex(["Alpha"], 0, "a")).toBe(0);
  });
});
