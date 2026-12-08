import { describe, it, expect } from "vitest";
import { nextOptionIndex } from "./listboxNavigation";

describe("nextOptionIndex", () => {
  it("moves with the arrows, Home and End", () => {
    expect(nextOptionIndex("ArrowDown", 1, 4)).toBe(2);
    expect(nextOptionIndex("ArrowUp", 1, 4)).toBe(0);
    expect(nextOptionIndex("Home", 3, 4)).toBe(0);
    expect(nextOptionIndex("End", 0, 4)).toBe(3);
  });

  it("stops at either end and ignores other keys", () => {
    expect(nextOptionIndex("ArrowDown", 3, 4)).toBeNull();
    expect(nextOptionIndex("ArrowUp", 0, 4)).toBeNull();
    expect(nextOptionIndex("End", 0, 0)).toBeNull();
    expect(nextOptionIndex("Enter", 1, 4)).toBeNull();
  });
});
