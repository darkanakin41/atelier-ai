import { describe, it, expect } from "vitest";
import { equalSizes, normalize, appendSize, removeSize, resizeAt } from "./paneSizes";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("equalSizes", () => {
  it("returns empty for non-positive counts", () => {
    expect(equalSizes(0)).toEqual([]);
    expect(equalSizes(-2)).toEqual([]);
  });

  it("splits evenly and sums to 1", () => {
    expect(equalSizes(1)).toEqual([1]);
    const three = equalSizes(3);
    expect(three).toHaveLength(3);
    expect(sum(three)).toBeCloseTo(1);
    expect(three[0]).toBeCloseTo(1 / 3);
  });
});

describe("normalize", () => {
  it("returns equal sizes when missing or length mismatched", () => {
    expect(normalize(undefined, 2)).toEqual([0.5, 0.5]);
    expect(normalize([0.9], 2)).toEqual([0.5, 0.5]);
  });

  it("returns empty for non-positive count", () => {
    expect(normalize([0.5, 0.5], 0)).toEqual([]);
  });

  it("falls back to equal when the sum is non-positive", () => {
    expect(normalize([0, 0], 2)).toEqual([0.5, 0.5]);
    expect(normalize([-1, -1], 2)).toEqual([0.5, 0.5]);
  });

  it("floors non-finite values and never emits NaN/Infinity", () => {
    expect(normalize([Infinity, Infinity], 2)).toEqual([0.5, 0.5]);
    expect(normalize([NaN, NaN], 2)).toEqual([0.5, 0.5]);
    const mixed = normalize([Infinity, 0.5], 2);
    expect(mixed).toEqual([0, 1]);
    expect(mixed.every((n) => Number.isFinite(n))).toBe(true);
  });

  it("rescales a valid array to sum 1, flooring negatives to 0", () => {
    const out = normalize([2, 2], 2);
    expect(out).toEqual([0.5, 0.5]);
    const out2 = normalize([3, 1], 2);
    expect(sum(out2)).toBeCloseTo(1);
    expect(out2[0]).toBeCloseTo(0.75);
    const out3 = normalize([-1, 3], 2);
    expect(out3).toEqual([0, 1]);
  });
});

describe("appendSize", () => {
  it("yields [1] when starting empty", () => {
    expect(appendSize([])).toEqual([1]);
  });

  it("gives the new pane 1/(n+1) and keeps the sum at 1", () => {
    const out = appendSize([0.5, 0.5]);
    expect(out).toHaveLength(3);
    expect(sum(out)).toBeCloseTo(1);
    expect(out[2]).toBeCloseTo(1 / 3);
    expect(out[0]).toBeCloseTo(1 / 3);
  });

  it("preserves relative proportions of existing panes", () => {
    const out = appendSize([0.75, 0.25]);
    expect(out[0] / out[1]).toBeCloseTo(3);
    expect(sum(out)).toBeCloseTo(1);
  });
});

describe("removeSize", () => {
  it("drops the index and renormalizes to sum 1", () => {
    const out = removeSize([0.25, 0.25, 0.5], 2);
    expect(out).toHaveLength(2);
    expect(out).toEqual([0.5, 0.5]);
  });

  it("preserves relative proportions of the survivors", () => {
    const out = removeSize([0.6, 0.3, 0.1], 2);
    expect(sum(out)).toBeCloseTo(1);
    expect(out[0] / out[1]).toBeCloseTo(2);
  });

  it("returns empty when the last pane is removed", () => {
    expect(removeSize([1], 0)).toEqual([]);
  });
});

describe("resizeAt", () => {
  it("is a no-op when the index has no right neighbour", () => {
    const sizes = [0.5, 0.5];
    expect(resizeAt(sizes, 1, 0.1, 0.1)).toBe(sizes);
    expect(resizeAt(sizes, -1, 0.1, 0.1)).toBe(sizes);
  });

  it("moves space from the right pane to the left and keeps the sum", () => {
    const out = resizeAt([0.5, 0.5], 0, 0.2, 0.1);
    expect(out).toEqual([0.7, 0.30000000000000004]);
    expect(sum(out)).toBeCloseTo(1);
  });

  it("only redistributes within the adjacent pair, leaving others untouched", () => {
    const out = resizeAt([0.2, 0.4, 0.4], 1, 0.1, 0.05);
    expect(out[0]).toBeCloseTo(0.2);
    expect(out[1]).toBeCloseTo(0.5);
    expect(out[2]).toBeCloseTo(0.3);
  });

  it("clamps so neither pane drops below minFraction", () => {
    const out = resizeAt([0.5, 0.5], 0, 0.9, 0.1);
    expect(out[1]).toBeCloseTo(0.1);
    expect(out[0]).toBeCloseTo(0.9);
  });

  it("clamps the left pane at the minimum when shrunk too far", () => {
    const out = resizeAt([0.5, 0.5], 0, -0.9, 0.1);
    expect(out[0]).toBeCloseTo(0.1);
    expect(out[1]).toBeCloseTo(0.9);
  });

  it("splits evenly when the pair cannot honour the minimum", () => {
    const out = resizeAt([0.1, 0.1], 0, 0.5, 0.2);
    expect(out[0]).toBeCloseTo(0.1);
    expect(out[1]).toBeCloseTo(0.1);
  });
});
