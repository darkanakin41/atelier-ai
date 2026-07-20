import { describe, it, expect } from "vitest";
import { parseError, isBinaryFileError, isNotFoundError } from "./error";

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

describe("isBinaryFileError", () => {
  it("is true for a parse_error code", () => {
    expect(isBinaryFileError({ code: "parse_error", message: "not a valid UTF-8 text file" })).toBe(true);
  });

  it("is false for an io_error code", () => {
    expect(isBinaryFileError({ code: "io_error", message: "File too large (600 KB)" })).toBe(false);
  });

  it("is false for a plain string", () => {
    expect(isBinaryFileError("permission denied")).toBe(false);
  });

  it("is false for an Error object without a code", () => {
    expect(isBinaryFileError(new Error("file not found"))).toBe(false);
  });

  it("is false for null and undefined", () => {
    expect(isBinaryFileError(null)).toBe(false);
    expect(isBinaryFileError(undefined)).toBe(false);
  });
});

describe("isNotFoundError", () => {
  it("is true for a not_found code", () => {
    expect(isNotFoundError({ code: "not_found", message: "file not found" })).toBe(true);
  });

  it("is false for an io_error code", () => {
    expect(isNotFoundError({ code: "io_error", message: "permission denied" })).toBe(false);
  });

  it("is false for a plain string", () => {
    expect(isNotFoundError("permission denied")).toBe(false);
  });

  it("is false for an Error object without a code", () => {
    expect(isNotFoundError(new Error("file not found"))).toBe(false);
  });

  it("is false for null and undefined", () => {
    expect(isNotFoundError(null)).toBe(false);
    expect(isNotFoundError(undefined)).toBe(false);
  });
});
