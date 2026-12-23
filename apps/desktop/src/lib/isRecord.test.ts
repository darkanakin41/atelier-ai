import { describe, it, expect } from "vitest";
import { isRecord } from "./isRecord";

describe("isRecord", () => {
  it("accepts a plain object only", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    for (const value of [null, undefined, [], "text", 1]) expect(isRecord(value)).toBe(false);
  });
});
