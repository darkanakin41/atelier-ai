import { describe, it, expect } from "vitest";
import { quantizeHue } from "./quantizeHue";

describe("quantizeHue", () => {
  it("is deterministic for a given hash", () => {
    expect(quantizeHue(42)).toBe(quantizeHue(42));
  });

  it("returns one of exactly 12 values, 30° apart", () => {
    const seen = new Set<number>();
    for (let hash = 0; hash < 1000; hash++) seen.add(quantizeHue(hash));
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]);
  });

  it("never returns a hue in [10, 25], the brand accent's range", () => {
    for (let hash = 0; hash < 1000; hash++) {
      const hue = quantizeHue(hash);
      expect(hue < 10 || hue > 25).toBe(true);
    }
  });

  it("handles a negative hash the same as its absolute value", () => {
    expect(quantizeHue(-7)).toBe(quantizeHue(7));
  });
});
