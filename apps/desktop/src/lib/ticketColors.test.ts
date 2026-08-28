import { describe, it, expect } from "vitest";
import { labelColor } from "./ticketColors";

describe("labelColor", () => {
  it("is deterministic for a given name", () => {
    expect(labelColor("bug")).toEqual(labelColor("bug"));
  });

  it("gives different names different colors", () => {
    expect(labelColor("bug")).not.toEqual(labelColor("feature"));
  });

  it("returns a background and a text color", () => {
    const style = labelColor("p1");
    expect(style.backgroundColor).toBeTruthy();
    expect(style.color).toBeTruthy();
  });

  it("uses OKLCH, not HSL, for both colors (#392)", () => {
    const style = labelColor("p1");
    expect(style.backgroundColor).toMatch(/^oklch\(/);
    expect(style.color).toMatch(/^oklch\(/);
  });

  it("never generates a hue in [10, 25], the brand accent's range", () => {
    for (const name of ["bug", "feature", "p1", "p2", "docs", "urgent", "wontfix", "duplicate"]) {
      const [, hue] = /oklch\([\d.]+ [\d.]+ (\d+)deg/.exec(labelColor(name).color as string) ?? [];
      const h = Number(hue);
      expect(h < 10 || h > 25).toBe(true);
    }
  });
});
