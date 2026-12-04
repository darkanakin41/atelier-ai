import { describe, it, expect } from "vitest";
import { nextSessionIndex, sessionStripMeta } from "./sessionStrip";

describe("nextSessionIndex", () => {
  it("moves forward and backward by delta", () => {
    expect(nextSessionIndex(1, 4, 1)).toBe(2);
    expect(nextSessionIndex(2, 4, -1)).toBe(1);
  });

  it("wraps past either end", () => {
    expect(nextSessionIndex(3, 4, 1)).toBe(0);
    expect(nextSessionIndex(0, 4, -1)).toBe(3);
  });

  it("wraps deltas larger than the strip", () => {
    expect(nextSessionIndex(1, 3, 5)).toBe(0);
    expect(nextSessionIndex(1, 3, -5)).toBe(2);
  });

  it("keeps the index put for a zero delta", () => {
    expect(nextSessionIndex(2, 5, 0)).toBe(2);
  });

  it("clamps an out-of-range current index before stepping", () => {
    expect(nextSessionIndex(9, 3, 0)).toBe(2);
    expect(nextSessionIndex(-4, 3, 0)).toBe(0);
    expect(nextSessionIndex(7, 3, 1)).toBe(0);
  });

  it("returns 0 for an empty strip, and tolerates non-finite inputs", () => {
    expect(nextSessionIndex(1, 0, 1)).toBe(0);
    expect(nextSessionIndex(Number.NaN, 3, 1)).toBe(1);
    expect(nextSessionIndex(1, 3, Number.NaN)).toBe(1);
  });
});

describe("sessionStripMeta", () => {
  it("prefers an agent's context percentage over its cost", () => {
    expect(sessionStripMeta({ kind: "agent", contextPercent: 42, cost: "$1.20" })).toBe("42%");
  });

  it("rounds a fractional context percentage", () => {
    expect(sessionStripMeta({ kind: "agent", contextPercent: 41.6 })).toBe("42%");
  });

  it("falls back to cost when an agent has no context figure", () => {
    expect(sessionStripMeta({ kind: "agent", cost: "$0.80" })).toBe("$0.80");
  });

  it("shows cost for non-agent sessions", () => {
    expect(sessionStripMeta({ kind: "terminal", cost: "$2.00" })).toBe("$2.00");
  });

  it("falls back to the kind when there is neither context nor cost", () => {
    expect(sessionStripMeta({ kind: "terminal" })).toBe("terminal");
    expect(sessionStripMeta({ kind: "log" })).toBe("log");
  });
});
