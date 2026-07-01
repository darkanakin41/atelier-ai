import { describe, it, expect } from "vitest";
import { decodeOsc52, formatOsc52ToastMessage } from "./osc52";

describe("decodeOsc52", () => {
  it("decodes a valid ASCII payload", () => {
    expect(decodeOsc52("c;aGVsbG8=")).toBe("hello");
  });

  it("decodes a valid multi-byte UTF-8 payload", () => {
    expect(decodeOsc52("c;w6nDqcOp")).toBe("ééé");
  });

  it("returns null for the clipboard query form", () => {
    expect(decodeOsc52("c;?")).toBeNull();
  });

  it("returns null for malformed base64", () => {
    expect(decodeOsc52("c;not-valid-base64!!!")).toBeNull();
  });

  it("treats a payload with no selector prefix as the base64 payload itself", () => {
    expect(decodeOsc52("aGVsbG8=")).toBe("hello");
  });

  it("returns null for an empty payload", () => {
    expect(decodeOsc52("c;")).toBeNull();
  });
});

describe("formatOsc52ToastMessage", () => {
  it("leaves short text unchanged in the preview", () => {
    expect(formatOsc52ToastMessage("hello")).toBe(
      "Copied 5 characters to clipboard: hello",
    );
  });

  it("uses a singular character count for one-char text", () => {
    expect(formatOsc52ToastMessage("x")).toBe(
      "Copied 1 character to clipboard: x",
    );
  });

  it("does not truncate text exactly at the boundary", () => {
    const text = "a".repeat(40);
    expect(formatOsc52ToastMessage(text)).toBe(
      `Copied 40 characters to clipboard: ${text}`,
    );
  });

  it("truncates with an ellipsis when over the boundary", () => {
    const text = "a".repeat(41);
    expect(formatOsc52ToastMessage(text)).toBe(
      `Copied 41 characters to clipboard: ${"a".repeat(40)}…`,
    );
  });

  it("collapses control and newline characters in the preview", () => {
    expect(formatOsc52ToastMessage("a\n\tb c")).toBe(
      "Copied 6 characters to clipboard: a b c",
    );
  });
});
