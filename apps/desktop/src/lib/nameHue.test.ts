import { describe, it, expect } from "vitest";
import { hueForName } from "./nameHue";

describe("hueForName", () => {
  it("is deterministic for a given name", () => {
    expect(hueForName("Ada Okoye")).toBe(hueForName("Ada Okoye"));
    expect(hueForName("atelier")).toBe(hueForName("atelier"));
  });

  it("gives different hues to distinct names", () => {
    expect(hueForName("Ada Okoye")).not.toBe(hueForName("Ben Carter"));
    expect(hueForName("atelier")).not.toBe(hueForName("my-project"));
  });

  it("always returns a hue in [0, 360)", () => {
    for (const name of ["", "a", "Ada Okoye", "my-project", "\u{1f600}", "x".repeat(200)]) {
      const hue = hueForName(name);
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
    }
  });
});
