import { describe, it, expect } from "vitest";
import { resolveSessionCommand } from "./resolveSessionCommand";
import type { Session } from "@/lib/workspaceTypes";
import { decodeRemoteScript } from "@/test/decodeRemoteScript";

const ws = { agentId: "claude" as const, folder: "/repo" };

function session(overrides: Partial<Session> & Pick<Session, "kind">): Session {
  return { sessionId: "s1", status: "idle", ...overrides } as Session;
}

describe("resolveSessionCommand", () => {
  it("builds a plain shell for terminal panes", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "terminal" }), undefined);
    expect(cmd.command).toBe("pwsh.exe");
    expect(cmd.cwd).toBe("/repo");
  });

  it("returns an empty command for file panes", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "file" }), undefined);
    expect(cmd).toEqual({ command: "", args: [], cwd: undefined });
  });

  it("returns the stored invocation for script panes", () => {
    const cmd = resolveSessionCommand(
      ws,
      session({ kind: "script", scriptCommand: "npm", scriptArgs: ["run", "dev"], scriptCwd: "/pkg" }),
      undefined,
    );
    expect(cmd).toEqual({ command: "npm", args: ["run", "dev"], cwd: "/pkg" });
  });

  it("falls back to empty args/command for a script pane missing its fields", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "script" }), undefined);
    expect(cmd).toEqual({ command: "", args: [], cwd: undefined });
  });

  it("returns the stored invocation for log panes", () => {
    const cmd = resolveSessionCommand(
      ws,
      session({ kind: "log", logCommand: "pwsh.exe", logArgs: ["-Command", "tail -f build.log"], logCwd: "/repo" }),
      undefined,
    );
    expect(cmd).toEqual({ command: "pwsh.exe", args: ["-Command", "tail -f build.log"], cwd: "/repo" });
  });

  it("falls back to empty args/command for a log pane missing its fields", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "log" }), undefined);
    expect(cmd).toEqual({ command: "", args: [], cwd: undefined });
  });

  it("builds the agent command via buildCommand for agent panes", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "agent" }), undefined);
    expect(cmd.command).toBe("pwsh.exe");
    expect(cmd.cwd).toBe("/repo");
    expect(cmd.args[cmd.args.length - 1]).toContain("claude");
  });

  it("omits --session-id and --resume for an agent pane without a claudeSessionId", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "agent" }), undefined);
    const launch = cmd.args[cmd.args.length - 1];
    expect(launch).not.toContain("--session-id");
    expect(launch).not.toContain("--resume");
  });

  it("assigns --session-id for a first agent launch and --resume once started", () => {
    const first = resolveSessionCommand(
      ws,
      session({ kind: "agent", claudeSessionId: "uuid-1" }),
      undefined,
    );
    expect(first.args[first.args.length - 1]).toContain("--session-id uuid-1");

    const resumed = resolveSessionCommand(
      ws,
      session({ kind: "agent", claudeSessionId: "uuid-1", claudeSessionStarted: true }),
      undefined,
    );
    expect(resumed.args[resumed.args.length - 1]).toContain("--resume uuid-1");
  });

  it("tunnels through ssh for a remote agent workspace", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box" },
      session({ kind: "agent" }),
      "$HOME/.atelier/status/s1_0.jsonl",
    );
    expect(cmd.command).toBe("ssh");
    expect(cmd.args).toContain("box");
  });

  it("includes combinedContext in the agent prompt when folders.length > 1", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo/frontend", folders: ["/repo/backend", "/repo/shared"], combinedContext: "merged CLAUDE.md context" },
      session({ kind: "agent" }),
      undefined,
    );
    expect(cmd.args[cmd.args.length - 1]).toContain("merged CLAUDE.md context");
  });

  it("is unchanged when folders is absent — regression check for existing single-folder workspaces", () => {
    const withFolders = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", combinedContext: "should be ignored" },
      session({ kind: "agent" }),
      undefined,
    );
    const withoutFolders = resolveSessionCommand(ws, session({ kind: "agent" }), undefined);
    expect(withFolders).toEqual(withoutFolders);
    expect(withFolders.args[withFolders.args.length - 1]).not.toContain("should be ignored");
  });

  it("does not use combinedContext when only one secondary folder is present", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", folders: ["/repo/backend"], combinedContext: "should be ignored" },
      session({ kind: "agent" }),
      undefined,
    );
    expect(cmd.args[cmd.args.length - 1]).not.toContain("should be ignored");
  });

  it("forwards env into the remote script for a remote agent pane (#416)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box", env: { FOO: "bar" } },
      session({ kind: "agent" }),
      undefined,
    );
    expect(decodeRemoteScript(cmd)).toContain("export FOO='bar'; ");
  });

  it("forwards env into the remote script for a remote terminal pane (#416)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box", env: { FOO: "bar" } },
      session({ kind: "terminal" }),
      undefined,
    );
    expect(decodeRemoteScript(cmd)).toContain("export FOO='bar'; ");
  });

  it("rebuilds a remote script pane's invocation from current env instead of replaying stored scriptArgs (#422)", () => {
    const stale = session({
      kind: "script",
      name: "build",
      scriptCommand: "ssh",
      scriptArgs: ["stale", "args", "baked", "with", "old", "env"],
      scriptInvocation: "npm run build",
      scriptFolder: "/repo",
    });
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box", env: { FOO: "fresh" } },
      stale,
      undefined,
    );
    expect(cmd.command).toBe("ssh");
    expect(cmd.args).not.toEqual(["stale", "args", "baked", "with", "old", "env"]);
    expect(decodeRemoteScript(cmd)).toContain("export FOO='fresh'; ");
    expect(decodeRemoteScript(cmd)).toContain("npm run build");
  });

  it("rebuilds a remote log pane's invocation from current env instead of replaying stored logArgs (#422)", () => {
    const stale = session({
      kind: "log",
      name: "tail -f build.log",
      logCommand: "ssh",
      logArgs: ["stale", "args", "baked", "with", "old", "env"],
      logInvocation: "tail -f build.log",
      logFolder: "/repo",
    });
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box", env: { FOO: "fresh" } },
      stale,
      undefined,
    );
    expect(cmd.command).toBe("ssh");
    expect(cmd.args).not.toEqual(["stale", "args", "baked", "with", "old", "env"]);
    expect(decodeRemoteScript(cmd)).toContain("export FOO='fresh'; ");
    expect(decodeRemoteScript(cmd)).toContain("tail -f build.log");
  });

  it("replays the stored spec verbatim for a remote script/log pane with no persisted invocation (pre-#422 blueprint)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box", env: { FOO: "fresh" } },
      session({ kind: "script", scriptCommand: "npm", scriptArgs: ["run", "dev"], scriptCwd: "/pkg" }),
      undefined,
    );
    expect(cmd).toEqual({ command: "npm", args: ["run", "dev"], cwd: "/pkg" });
  });

  it("writes the root-pid marker for a remote agent pane (#447)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box" },
      session({ kind: "agent" }),
      undefined,
    );
    expect(decodeRemoteScript(cmd)).toContain('echo $$ > "$HOME/.atelier/pid/s1_0.pid"');
  });

  it("writes the root-pid marker for a remote terminal pane (#447)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box" },
      session({ kind: "terminal" }),
      undefined,
    );
    expect(decodeRemoteScript(cmd)).toContain('echo $$ > "$HOME/.atelier/pid/s1_0.pid"');
  });

  it("does not write a root-pid marker for a local agent pane", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "agent" }), undefined);
    expect(cmd.args.join(" ")).not.toContain("echo $$");
  });

  it("does not write a root-pid marker for a remote script pane (no launch script to write it into)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box" },
      session({ kind: "script", scriptCommand: "npm", scriptArgs: ["run", "dev"], scriptCwd: "/pkg" }),
      undefined,
    );
    expect(cmd).toEqual({ command: "npm", args: ["run", "dev"], cwd: "/pkg" });
  });

  it("does not write a root-pid marker for a remote log pane (no launch script to write it into)", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box" },
      session({ kind: "log", logCommand: "pwsh.exe", logArgs: ["-Command", "tail -f build.log"], logCwd: "/repo" }),
      undefined,
    );
    expect(cmd).toEqual({ command: "pwsh.exe", args: ["-Command", "tail -f build.log"], cwd: "/repo" });
  });

  it("does not rebuild a local script pane's invocation (no staleness problem to fix)", () => {
    const cmd = resolveSessionCommand(
      ws,
      session({
        kind: "script",
        scriptCommand: "npm",
        scriptArgs: ["run", "dev"],
        scriptCwd: "/pkg",
        scriptInvocation: "npm run dev",
        scriptFolder: "/pkg",
      }),
      undefined,
    );
    expect(cmd).toEqual({ command: "npm", args: ["run", "dev"], cwd: "/pkg" });
  });

  it("launches the pane's own agent rather than the workspace default", () => {
    const cmd = resolveSessionCommand(ws, session({ kind: "agent", agentId: "opencode" }), undefined);
    const last = cmd.args[cmd.args.length - 1];
    expect(last).toContain("opencode");
    expect(last).not.toContain("claude");
  });

  it("resumes an OpenCode pane with OpenCode's session flag in a Claude workspace", () => {
    const cmd = resolveSessionCommand(
      ws,
      session({ kind: "agent", agentId: "opencode", claudeSessionId: "11111111-2222-3333-4444-555555555555", claudeSessionStarted: true }),
      undefined,
    );
    const last = cmd.args[cmd.args.length - 1];
    expect(last).toContain("--session ses_11111111222233334444555555555555");
    expect(last).not.toContain("--resume");
  });
});
