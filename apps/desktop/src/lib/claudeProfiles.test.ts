import { describe, it, expect } from "vitest";
import { configDirError, findProfile, hostKeyFor, withClaudeConfigDir } from "./claudeProfiles";

const WORK = { id: "p-1", label: "Work", configDir: "/home/u/.claude-work" };

describe("hostKeyFor", () => {
  it("is 'local' without a host, else the alias", () => {
    expect(hostKeyFor()).toBe("local");
    expect(hostKeyFor("prod")).toBe("prod");
  });
});

describe("findProfile", () => {
  it("finds the account by id", () => {
    expect(findProfile([WORK], "p-1")).toBe(WORK);
  });

  it("treats no id, the explicit host default and an unknown id as no account", () => {
    expect(findProfile([WORK], undefined)).toBeUndefined();
    expect(findProfile([WORK], "")).toBeUndefined();
    expect(findProfile([WORK], "gone")).toBeUndefined();
  });
});

describe("withClaudeConfigDir", () => {
  it("adds CLAUDE_CONFIG_DIR on top of the inherited env", () => {
    expect(withClaudeConfigDir({ A: "1" }, "/d")).toEqual({ A: "1", CLAUDE_CONFIG_DIR: "/d" });
    expect(withClaudeConfigDir(undefined, "/d")).toEqual({ CLAUDE_CONFIG_DIR: "/d" });
  });

  it("overrides a CLAUDE_CONFIG_DIR set in project env", () => {
    expect(withClaudeConfigDir({ CLAUDE_CONFIG_DIR: "/old" }, "/d")).toEqual({ CLAUDE_CONFIG_DIR: "/d" });
  });

  it("returns the env untouched (same reference) without a dir", () => {
    const env = { A: "1" };
    expect(withClaudeConfigDir(env, undefined)).toBe(env);
  });
});

describe("configDirError", () => {
  it("requires a value", () => {
    expect(configDirError("  ", true)).toMatch(/config folder/);
  });

  it("accepts an absolute POSIX path on a remote host", () => {
    expect(configDirError("/home/u/.claude-socios", true)).toBeNull();
  });

  it("rejects ~ and relative paths on a remote host", () => {
    expect(configDirError("~/.claude-socios", true)).toMatch(/absolute/);
    expect(configDirError(".claude-socios", true)).toMatch(/absolute/);
  });

  it("accepts drive-letter and UNC paths locally", () => {
    expect(configDirError("C:\\Users\\u\\.claude-work", false)).toBeNull();
    expect(configDirError("d:/claude", false)).toBeNull();
    expect(configDirError("\\\\server\\share\\claude", false)).toBeNull();
  });

  it("rejects relative and ~ paths locally", () => {
    expect(configDirError("~\\.claude-work", false)).toMatch(/absolute/);
    expect(configDirError("claude-work", false)).toMatch(/absolute/);
  });
});
