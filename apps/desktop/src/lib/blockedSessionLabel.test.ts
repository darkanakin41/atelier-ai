import { describe, expect, it } from "vitest";
import { blockedSessionLabel } from "./blockedSessionLabel";

describe("blockedSessionLabel", () => {
  it("uses the singular form for 1", () => {
    expect(blockedSessionLabel(1)).toBe("1 needs you");
  });

  it("uses the plural form for 0", () => {
    expect(blockedSessionLabel(0)).toBe("0 need you");
  });

  it("uses the plural form for more than 1", () => {
    expect(blockedSessionLabel(3)).toBe("3 need you");
  });
});
