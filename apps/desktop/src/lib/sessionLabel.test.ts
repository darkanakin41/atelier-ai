import { describe, expect, it } from "vitest";
import { defaultSessionLabel, sessionLabel } from "@/lib/sessionLabel";

describe("defaultSessionLabel", () => {
  it("labels a terminal pane SHELL", () => {
    expect(defaultSessionLabel("terminal", 0)).toBe("SHELL");
  });

  it("labels a script pane TOOL", () => {
    expect(defaultSessionLabel("script", 0)).toBe("TOOL");
  });

  it("labels a log pane LOG", () => {
    expect(defaultSessionLabel("log", 0)).toBe("LOG");
  });

  it("labels a file pane FILE", () => {
    expect(defaultSessionLabel("file", 0)).toBe("FILE");
  });

  it("labels an agent pane by its 1-based, zero-padded index", () => {
    expect(defaultSessionLabel("agent", 0)).toBe("#01");
    expect(defaultSessionLabel("agent", 9)).toBe("#10");
  });
});

describe("sessionLabel", () => {
  it("prefers the session's custom name when set", () => {
    expect(sessionLabel({ kind: "agent", name: "Refactor" }, 2)).toBe("Refactor");
  });

  it("falls back to the default label when unnamed", () => {
    expect(sessionLabel({ kind: "agent", name: undefined }, 2)).toBe("#03");
  });
});
