import { describe, it, expect } from "vitest";
import { staggerDelayStyle } from "./staggerDelayStyle";

describe("staggerDelayStyle", () => {
  it("returns an animationDelay proportional to index * ms", () => {
    expect(staggerDelayStyle(3, 30, false)).toEqual({ animationDelay: "90ms" });
  });

  it("returns undefined when reduced motion is preferred", () => {
    expect(staggerDelayStyle(3, 30, true)).toBeUndefined();
  });

  it("returns a zero delay for the first index", () => {
    expect(staggerDelayStyle(0, 35, false)).toEqual({ animationDelay: "0ms" });
  });
});
