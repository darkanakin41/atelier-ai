import { describe, it, expect } from "vitest";
import { downloadPercent } from "./updates";

describe("downloadPercent", () => {
  it("is undefined while the size is unknown", () => {
    expect(downloadPercent({ downloaded: 10, total: null })).toBeUndefined();
    expect(downloadPercent({ downloaded: 10, total: 0 })).toBeUndefined();
  });

  it("rounds down to a whole percent", () => {
    expect(downloadPercent({ downloaded: 1, total: 3 })).toBe(33);
  });

  it("never passes 100", () => {
    expect(downloadPercent({ downloaded: 12, total: 10 })).toBe(100);
  });
});
