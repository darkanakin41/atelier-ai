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
});
