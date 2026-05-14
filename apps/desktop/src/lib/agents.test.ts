import { describe, it, expect } from "vitest";
import { buildCommand, buildTerminalCommand } from "./agents";

describe("buildCommand", () => {
  describe("local workspace", () => {
    it("returns native command with cwd set to folder", () => {
      const result = buildCommand("claude", "/home/user/project");
      expect(result.command).toBe("pwsh.exe");
      expect(result.args).toEqual(["-NoLogo", "-NoProfile", "-Command", "claude"]);
      expect(result.cwd).toBe("/home/user/project");
    });
  });

  describe("remote workspace", () => {
    it("uses ssh with bash login shell", () => {
      const result = buildCommand("claude", "/home/user/project", "myserver");
      expect(result.command).toBe("ssh");
      expect(result.args[0]).toBe("-t");
      expect(result.args[1]).toBe("myserver");
      expect(result.args[2]).toContain("bash -l -c");
      expect(result.args[2]).toContain("claude");
      expect(result.cwd).toBeUndefined();
    });

    it("wraps folder in single quotes", () => {
      const result = buildCommand("claude", "/home/user/my project", "myserver");
      expect(result.args[2]).toContain("cd '/home/user/my project'");
    });

    it("escapes single quotes in folder path", () => {
      const result = buildCommand("claude", "/home/user/it's here", "myserver");
      expect(result.args[2]).toContain("cd '/home/user/it'\\''s here'");
    });
  });
});

describe("buildTerminalCommand", () => {
  it("returns pwsh for local workspace", () => {
    const result = buildTerminalCommand("/home/user/project");
    expect(result.command).toBe("pwsh.exe");
    expect(result.args).toEqual(["-NoLogo", "-NoProfile"]);
    expect(result.cwd).toBe("/home/user/project");
  });

  it("uses ssh exec shell for remote workspace", () => {
    const result = buildTerminalCommand("/home/user/project", "myserver");
    expect(result.command).toBe("ssh");
    expect(result.args[0]).toBe("-t");
    expect(result.args[1]).toBe("myserver");
    expect(result.args[2]).toContain("exec");
    expect(result.cwd).toBeUndefined();
  });

  it("escapes single quotes in remote folder path", () => {
    const result = buildTerminalCommand("/home/user/it's here", "myserver");
    expect(result.args[2]).toContain("cd '/home/user/it'\\''s here'");
  });
});
