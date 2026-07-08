import { describe, it, expect } from "vitest";
import { deriveSessionTitle } from "./sessionTitle";

describe("deriveSessionTitle", () => {
  it("returns the trimmed message unchanged when under the length limit", () => {
    expect(deriveSessionTitle("  Fix the login bug  ")).toBe("Fix the login bug");
  });

  it("collapses newlines and repeated whitespace into single spaces", () => {
    expect(deriveSessionTitle("Fix the\nlogin   bug\t\tplease")).toBe("Fix the login bug please");
  });

  it("truncates a long message to 59 chars plus an ellipsis", () => {
    const long = "a".repeat(100);
    const result = deriveSessionTitle(long)!;
    expect(result.length).toBe(60);
    expect(result.endsWith("…")).toBe(true);
    expect(result.slice(0, -1)).toBe("a".repeat(59));
  });

  it("leaves a message of exactly the max length unchanged", () => {
    const exact = "a".repeat(60);
    const result = deriveSessionTitle(exact);
    expect(result).toBe(exact);
    expect(result).not.toContain("…");
  });

  it("does not split a surrogate pair straddling the truncation boundary", () => {
    const message = `${"a".repeat(58)}${"😀".repeat(5)}`;
    const result = deriveSessionTitle(message)!;
    expect(result).toBe(`${"a".repeat(58)}😀…`);
    expect(result).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(result).not.toContain("�");
  });

  it("returns undefined for an empty string", () => {
    expect(deriveSessionTitle("")).toBeUndefined();
  });

  it("returns undefined for a whitespace-only string", () => {
    expect(deriveSessionTitle("   \n\t  ")).toBeUndefined();
  });
});
