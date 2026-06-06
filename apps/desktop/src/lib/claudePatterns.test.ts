import { describe, it, expect } from "vitest";
import { isWaitingForInput, isIdlePrompt } from "./claudePatterns";

describe("isWaitingForInput", () => {
  it("matches [y/n]", () => expect(isWaitingForInput("Allow? [y/n]")).toBe(true));
  it("matches [Y/n] (mixed case)", () => expect(isWaitingForInput("Allow? [Y/n]")).toBe(true));
  it("matches [y/N]", () => expect(isWaitingForInput("Allow? [y/N]")).toBe(true));
  it("matches a numbered choice menu", () => expect(isWaitingForInput("[1] Yes  [2] No")).toBe(true));
  it("matches the selection cursor", () => expect(isWaitingForInput("❯ 1. Yes")).toBe(true));
  it("strips ANSI before matching", () =>
    expect(isWaitingForInput("\x1b[2mAllow? [y/n]\x1b[0m")).toBe(true));
  it("ignores plain output", () => expect(isWaitingForInput("Writing file...")).toBe(false));
});

describe("isIdlePrompt", () => {
  it("matches the idle shortcuts hint", () => {
    expect(isIdlePrompt("\x1b[2m? for shortcuts\x1b[0m")).toBe(true);
  });
  it("matches case-insensitively", () => {
    expect(isIdlePrompt("? for Shortcuts")).toBe(true);
  });
  it("does not match working output", () => {
    expect(isIdlePrompt("Running tests... 42 passed")).toBe(false);
  });
});
