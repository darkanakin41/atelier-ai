import { describe, it, expect } from "vitest";
import { computeApprovalKeystrokes } from "./permissionKeystrokes";

describe("computeApprovalKeystrokes", () => {
  it("approve sends Enter alone when Yes is already the cursor", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\r");
  });

  it("deny sends Down+Enter when Yes is the cursor and No is next", () => {
    const screen = "Do you want to proceed?\n❯ 1. Yes\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\x1b[B\r");
  });

  it("approve sends Up+Enter when No is the cursor and Yes is above", () => {
    const screen = "Do you want to proceed?\n  1. Yes\n❯ 2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\x1b[A\r");
  });

  it("deny sends Enter alone when No is already the cursor", () => {
    const screen = "Do you want to proceed?\n  1. Yes\n❯ 2. No\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\r");
  });

  it("handles the plain (unnumbered) yes/no shape", () => {
    const screen = "Proceed?\n❯ Yes\n  No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\r");
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\x1b[B\r");
  });

  it("prefers the exact 'no' option over a 'no, and tell claude…' variant", () => {
    const screen = "❯ 1. Yes\n  2. No\n  3. No, and tell Claude what to do differently\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\x1b[B\r");
  });

  it("falls back to a 'yes, and…' variant when no exact 'yes' option exists", () => {
    const screen = "❯ 1. Yes, and don't ask again\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\r");
  });

  it("falls back to a 'no, and tell claude…' variant when no exact 'no' option exists", () => {
    const screen = "❯ Yes\n  No, and tell Claude what to do differently\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBe("\x1b[B\r");
  });

  it("repeats Down the right number of times for a multi-line hop", () => {
    const screen = "❯ 2. No\n  No, and tell Claude what to do differently\n  1. Yes\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\x1b[B\x1b[B\r");
  });

  it("repeats Up the right number of times for a multi-line hop", () => {
    const screen = "  1. Yes\n  No, and tell Claude what to do differently\n❯ 2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBe("\x1b[A\x1b[A\r");
  });

  it("returns null when no recognizable option list is present", () => {
    const screen = "Do you want to proceed? (y/n)\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBeNull();
    expect(computeApprovalKeystrokes(screen, "deny")).toBeNull();
  });

  it("returns null when an option list is present but nothing is visibly highlighted", () => {
    const screen = "  1. Yes\n  2. No\n";
    expect(computeApprovalKeystrokes(screen, "approve")).toBeNull();
  });

  it("returns null when the wanted option isn't present at all", () => {
    const screen = "❯ 1. Yes\n";
    expect(computeApprovalKeystrokes(screen, "deny")).toBeNull();
  });
});
