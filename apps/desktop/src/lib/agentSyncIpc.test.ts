import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const listeners = vi.hoisted(() => ({ handler: undefined as ((e: { payload: unknown }) => void) | undefined, off: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_event: string, handler: (e: { payload: unknown }) => void) => {
    listeners.handler = handler;
    return listeners.off;
  }),
}));

import { runAgentSyncStep, runConnectorSyncStep, setClaudeAutoUpdater } from "./agentSyncIpc";
import { emptyConnector } from "./connectors";

beforeEach(() => {
  invoke.mockReset();
  listeners.off.mockReset();
});

describe("runAgentSyncStep", () => {
  it("passes this run's output lines on, ignores other runs', and stops listening when done", async () => {
    const lines: string[] = [];
    invoke.mockImplementation(async () => {
      listeners.handler?.({ payload: { id: "run-1", line: "Downloading" } });
      listeners.handler?.({ payload: { id: "run-2", line: "other" } });
      return { command: "claude update", exitCode: 0, timedOut: false, output: "Downloading" };
    });
    const request = { agent: "claude", action: "update", rule: "latest", version: null } as const;
    const outcome = await runAgentSyncStep("run-1", undefined, request, (line) => lines.push(line));
    expect(invoke).toHaveBeenCalledWith("run_agent_sync_step", { runId: "run-1", host: null, step: request });
    expect(lines).toEqual(["Downloading"]);
    expect(outcome.exitCode).toBe(0);
    expect(listeners.off).toHaveBeenCalled();
  });

  it("stops listening when the command fails to start", async () => {
    invoke.mockRejectedValue("ssh: connect to host forge port 22: Connection refused");
    const request = { agent: "claude", action: "install", rule: "latest", version: null } as const;
    await expect(runAgentSyncStep("run-1", "forge", request, () => {})).rejects.toBe(
      "ssh: connect to host forge port 22: Connection refused",
    );
    expect(listeners.off).toHaveBeenCalled();
  });
});

describe("setClaudeAutoUpdater", () => {
  it("sends the default account as no config folder", async () => {
    invoke.mockResolvedValue(true);
    expect(await setClaudeAutoUpdater("forge", "", true)).toBe(true);
    expect(invoke).toHaveBeenCalledWith("set_claude_auto_updater", { host: "forge", configDir: null, disabled: true });
    await setClaudeAutoUpdater(undefined, "/home/me/.claude-work", false);
    expect(invoke).toHaveBeenLastCalledWith("set_claude_auto_updater", {
      host: null,
      configDir: "/home/me/.claude-work",
      disabled: false,
    });
  });
});

describe("runConnectorSyncStep", () => {
  it("sends the structured step and passes this run's lines on", async () => {
    const lines: string[] = [];
    invoke.mockImplementation(async () => {
      listeners.handler?.({ payload: { id: "run-1", line: "Added stdio MCP server playwright" } });
      return { command: "claude mcp add-json playwright - --scope user", exitCode: 0, timedOut: false, output: "" };
    });
    const request = {
      connector: { ...emptyConnector(), name: "playwright", command: "npx" },
      accounts: [{ configDir: "", replace: false }],
      claudeVersion: "2.1.400",
    };
    await runConnectorSyncStep("run-1", "forge", request, (line) => lines.push(line));
    expect(invoke).toHaveBeenCalledWith("run_connector_sync_step", { runId: "run-1", host: "forge", step: request });
    expect(lines).toEqual(["Added stdio MCP server playwright"]);
    expect(listeners.off).toHaveBeenCalled();
  });
});
