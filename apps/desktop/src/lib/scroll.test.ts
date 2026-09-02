import { describe, it, expect } from "vitest";
import { isScrolledNearBottom } from "./scroll";

describe("isScrolledNearBottom", () => {
  it("is true when the remaining scroll distance is within the threshold", () => {
    expect(isScrolledNearBottom({ scrollTop: 460, scrollHeight: 500, clientHeight: 50 })).toBe(true);
  });

  it("is false when there is more than the threshold left to scroll", () => {
    expect(isScrolledNearBottom({ scrollTop: 0, scrollHeight: 500, clientHeight: 50 })).toBe(false);
  });

  it("is true at the exact bottom", () => {
    expect(isScrolledNearBottom({ scrollTop: 450, scrollHeight: 500, clientHeight: 50 })).toBe(true);
  });

  it("respects a custom threshold", () => {
    expect(isScrolledNearBottom({ scrollTop: 400, scrollHeight: 500, clientHeight: 50 }, 60)).toBe(true);
    expect(isScrolledNearBottom({ scrollTop: 400, scrollHeight: 500, clientHeight: 50 }, 40)).toBe(false);
  });
});
