import { describe, it, expect } from "vitest";
import { labelColor, statusColor } from "./ticketColors";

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

describe("statusColor", () => {
  it("greens an opened status and blues a closed one", () => {
    expect(statusColor("opened")).not.toEqual(statusColor("closed"));
    expect(statusColor("opened")).toEqual(statusColor("open"));
  });

  it("uses a distinct color for merged", () => {
    expect(statusColor("merged")).not.toEqual(statusColor("closed"));
    expect(statusColor("merged")).not.toEqual(statusColor("opened"));
  });

  it("falls back to a neutral grey for an unknown status", () => {
    expect(statusColor("whatever").color).toContain("0%");
  });
});
