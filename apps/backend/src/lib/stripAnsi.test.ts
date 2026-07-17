import { describe, it, expect } from "vitest";
import { stripAnsi } from "./stripAnsi.js";

describe("stripAnsi", () => {
  it("removes SGR color codes", () => {
    expect(stripAnsi("\x1b[32mhello\x1b[0m")).toBe("hello");
  });

  it("removes cursor-movement CSI sequences", () => {
    expect(stripAnsi("\x1b[2Jclear\x1b[H")).toBe("clear");
  });

  it("removes OSC sequences terminated by BEL", () => {
    expect(stripAnsi("\x1b]0;window title\x07visible text")).toBe("visible text");
  });

  it("leaves plain text untouched", () => {
    expect(stripAnsi("no escapes here")).toBe("no escapes here");
  });

  it("returns an empty string for empty input", () => {
    expect(stripAnsi("")).toBe("");
  });

  it("preserves unicode content around stripped codes", () => {
    expect(stripAnsi("\x1b[1m日本語\x1b[0m")).toBe("日本語");
  });

  it("removes private-mode CSI sequences (cursor hide/show)", () => {
    expect(stripAnsi("\x1b[?25lhello\x1b[?25h")).toBe("hello");
  });

  it("removes bracketed-paste-mode toggle sequences", () => {
    expect(stripAnsi("\x1b[?2004hprompt\x1b[?2004l")).toBe("prompt");
  });
});
