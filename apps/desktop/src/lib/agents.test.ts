import { describe, it, expect } from "vitest";
import { buildCommand, buildTerminalCommand } from "./agents";

// Decodes the base64 payload embedded in the remote ssh command so tests can
// assert on the actual script that runs on the remote host.
function decodeRemoteScript(arg: string): string {
  const match = arg.match(/echo (\S+) \| base64 -d/);
  if (!match) throw new Error(`no base64 payload in: ${arg}`);
  return new TextDecoder().decode(Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0)));
}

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
      expect(result.args[1]).toBe("--");
      expect(result.args[2]).toBe("myserver");
      expect(result.args[3]).toContain("bash -l -c");
      expect(decodeRemoteScript(result.args[3])).toContain("claude");
      expect(result.cwd).toBeUndefined();
    });

    it("terminates ssh options with -- so a hostile host is not parsed as an option", () => {
      const result = buildCommand("claude", "/home/user/project", "-oProxyCommand=evil");
      expect(result.args[1]).toBe("--");
      expect(result.args[2]).toBe("-oProxyCommand=evil");
    });

    it("wraps folder in single quotes", () => {
      const result = buildCommand("claude", "/home/user/my project", "myserver");
      expect(decodeRemoteScript(result.args[3])).toContain("cd '/home/user/my project'");
    });

    it("escapes single quotes in folder path", () => {
      const result = buildCommand("claude", "/home/user/it's here", "myserver");
      expect(decodeRemoteScript(result.args[3])).toContain("cd '/home/user/it'\\''s here'");
    });

    it("neutralizes outer-quote-breaking metacharacters in folder via base64", () => {
      const result = buildCommand("claude", '/home/user/$(touch pwned)"`', "myserver");
      expect(decodeRemoteScript(result.args[3])).toContain('cd \'/home/user/$(touch pwned)"`\'');
    });

    it("round-trips a non-ASCII folder path through utf8 base64", () => {
      const result = buildCommand("claude", "/home/プロジェクト/café", "myserver");
      expect(() => decodeRemoteScript(result.args[3])).not.toThrow();
      expect(decodeRemoteScript(result.args[3])).toContain("cd '/home/プロジェクト/café'");
    });

    it("injects ATELIER_STATUS_FILE export into the remote script when statusPath given", () => {
      const result = buildCommand("claude", "/srv/app", "myhost", "$HOME/.atelier/status/s1_0.jsonl");
      const decoded = decodeRemoteScript(result.args[3]);
      expect(decoded).toContain("export ATELIER_STATUS_FILE=$HOME/.atelier/status/s1_0.jsonl");
      expect(decoded).toContain("$HOME"); // not single-quoted
    });

    it("omits the export when no statusPath", () => {
      const decoded = decodeRemoteScript(buildCommand("claude", "/srv/app", "myhost").args[3]);
      expect(decoded).not.toContain("ATELIER_STATUS_FILE");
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
    expect(result.args[1]).toBe("--");
    expect(result.args[2]).toBe("myserver");
    expect(decodeRemoteScript(result.args[3])).toContain("exec");
    expect(result.cwd).toBeUndefined();
  });

  it("terminates ssh options with -- so a hostile host is not parsed as an option", () => {
    const result = buildTerminalCommand("/home/user/project", "-oProxyCommand=evil");
    expect(result.args[1]).toBe("--");
    expect(result.args[2]).toBe("-oProxyCommand=evil");
  });

  it("escapes single quotes in remote folder path", () => {
    const result = buildTerminalCommand("/home/user/it's here", "myserver");
    expect(decodeRemoteScript(result.args[3])).toContain("cd '/home/user/it'\\''s here'");
  });

  it("neutralizes outer-quote-breaking metacharacters in folder via base64", () => {
    const result = buildTerminalCommand('/home/user/$(touch pwned)"`', "myserver");
    expect(decodeRemoteScript(result.args[3])).toContain('cd \'/home/user/$(touch pwned)"`\'');
  });
});
