import { describe, it, expect } from "vitest";
import { isWaitingForInput } from "./claudePatterns";

describe("isWaitingForInput", () => {
  it("returns false for plain output with no prompt", () => {
    expect(isWaitingForInput("Processing files...\nDone.")).toBe(false);
  });

  it("detects [y/n] lowercase prompt", () => {
    expect(isWaitingForInput("Allow bash command? [y/n]")).toBe(true);
  });

  it("detects [Y/n] mixed-case prompt", () => {
    expect(isWaitingForInput("Continue? [Y/n] ")).toBe(true);
  });

  it("detects [y/N] mixed-case prompt", () => {
    expect(isWaitingForInput("Overwrite file? [y/N]")).toBe(true);
  });

  it("detects numbered choice menus [1] ... [2]", () => {
    expect(isWaitingForInput("Pick an option:\n[1] Allow once  [2] Always allow  [3] Deny")).toBe(true);
  });

  it("detects Claude Code ❯ prompt at end of line", () => {
    expect(isWaitingForInput("Claude is ready\n❯ ")).toBe(true);
  });

  it("detects ❯ prompt with trailing space", () => {
    expect(isWaitingForInput("❯")).toBe(true);
  });

  it("strips ANSI escape codes before matching", () => {
    expect(isWaitingForInput("\x1b[32mAllow bash?\x1b[0m [y/n]")).toBe(true);
  });

  it("does not trigger on plain [1] without [2]", () => {
    expect(isWaitingForInput("Step [1] complete")).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isWaitingForInput("")).toBe(false);
  });

  it("detects ❯ at start of a selection line (permission prompt)", () => {
    expect(isWaitingForInput("Do you want to allow?\n❯ 1. Yes\n  2. No")).toBe(true);
  });

  it("detects ❯ anywhere in the chunk (TUI cursor-positioned dialogs)", () => {
    // Claude Code renders permission dialogs with cursor-positioning codes, not newlines.
    // After ANSI stripping, ❯ may appear mid-string rather than at a line start.
    expect(isWaitingForInput("some output text ❯ 1. Yes, allow")).toBe(true);
  });
});
