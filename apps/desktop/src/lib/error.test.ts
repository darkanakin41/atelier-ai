import { describe, it, expect } from "vitest";
import { parseError } from "./error";

describe("parseError", () => {
  it("extracts message from an Error object", () => {
    expect(parseError(new Error("boom"))).toBe("boom");
  });

  it("extracts message from a plain object with message string", () => {
    expect(parseError({ message: "oops" })).toBe("oops");
  });

  it("falls back to String() when message is not a string", () => {
    expect(parseError({ message: 42 })).toBe("[object Object]");
  });

  it("converts a string via String() when not an object", () => {
    expect(parseError("raw string")).toBe("raw string");
  });

  it("converts a number via String()", () => {
    expect(parseError(404)).toBe("404");
  });

  it("converts null via String()", () => {
    expect(parseError(null)).toBe("null");
  });

  it("converts undefined via String()", () => {
    expect(parseError(undefined)).toBe("undefined");
  });

  it("converts boolean via String()", () => {
    expect(parseError(false)).toBe("false");
  });
});
