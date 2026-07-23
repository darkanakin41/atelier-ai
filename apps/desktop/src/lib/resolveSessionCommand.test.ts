import { describe, it, expect } from "vitest";
import { resolveSessionCommand } from "./resolveSessionCommand";
import type { Session } from "@/lib/workspaceTypes";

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

  it("returns an empty command for watch, preview and file panes", () => {
    for (const kind of ["watch", "preview", "file"] as const) {
      const cmd = resolveSessionCommand(ws, session({ kind }), undefined);
      expect(cmd).toEqual({ command: "", args: [], cwd: undefined });
    }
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

  it("threads backendSessionId/backendUrl through to buildCommand for a remote agent workspace", () => {
    const cmd = resolveSessionCommand(
      { agentId: "claude", folder: "/repo", remoteHost: "box" },
      session({ kind: "agent" }),
      "$HOME/.atelier/status/s1_0.jsonl",
      { sessionId: "11111111-1111-4111-8111-111111111111", url: "http://localhost:3000" },
    );
    const encoded = cmd.args[cmd.args.length - 1].match(/echo (\S+) \| base64 -d/)?.[1] ?? "";
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
    expect(decoded).toContain("export ATELIER_BACKEND_SESSION_ID='11111111-1111-4111-8111-111111111111';");
    expect(decoded).toContain("export ATELIER_BACKEND_URL='http://localhost:3000';");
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
});
