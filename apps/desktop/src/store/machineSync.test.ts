import { describe, it, expect, vi, beforeEach } from "vitest";

const ipc = vi.hoisted(() => ({ runAgentSyncStep: vi.fn(), runConnectorSyncStep: vi.fn(), setClaudeAutoUpdater: vi.fn() }));
vi.mock("@/lib/agentSyncIpc", () => ipc);
const owners = vi.hoisted(() => ({ setAutoUpdaterOwner: vi.fn() }));
vi.mock("@/store/machineProfiles", () => ({ useMachineProfiles: { getState: () => owners } }));

import { useMachineSync, syncSummary } from "./machineSync";
import type { SyncStep } from "@/lib/profileDrift";
import { emptyConnector } from "@/lib/connectors";

const INSTALL: SyncStep = {
  id: "agent:claude",
  kind: "agent",
  agentId: "claude",
  action: "install",
  rule: { kind: "pinned", version: "2.1.40" },
  title: "Update Claude Code 2.1.31 → 2.1.40",
  command: "curl -fsSL https://claude.ai/install.sh | bash -s 2.1.40",
};
const OPENCODE: SyncStep = {
  id: "agent:opencode",
  kind: "agent",
  agentId: "opencode",
  action: "install",
  rule: { kind: "latest" },
  title: "Install OpenCode (Latest)",
  command: "curl -fsSL https://opencode.ai/v2/install | bash -s -- --no-modify-path",
};
const AUTO_OFF: SyncStep = {
  id: "auto-updater",
  kind: "auto-updater",
  disable: true,
  configDirs: ["", "/w"],
  title: "Turn off Claude Code auto-update",
  command: "Set env.DISABLE_AUTOUPDATER=1 in settings.json of 2 accounts",
};

const PLAYWRIGHT: SyncStep = {
  id: "connector:playwright",
  kind: "connector",
  connector: { ...emptyConnector(), name: "playwright", command: "npx", args: ["@playwright/mcp@latest"] },
  accounts: [{ configDir: "", replace: false }],
  claudeVersion: "2.1.400",
  title: "Add connector playwright",
  command: "claude mcp add-json playwright - --scope user",
};

const ok = (command: string) => ({ command, exitCode: 0, timedOut: false, output: "done" });

beforeEach(() => {
  useMachineSync.setState({ runs: {}, driftCounts: {} });
  ipc.runAgentSyncStep.mockReset();
  ipc.setClaudeAutoUpdater.mockReset();
  ipc.runConnectorSyncStep.mockReset();
  owners.setAutoUpdaterOwner.mockReset();
});

const run = () => useMachineSync.getState().runs.forge;

describe("start", () => {
  it("runs each step in order on the host and records the last output line", async () => {
    ipc.runAgentSyncStep.mockImplementation(async (_id, _host, _req, onLine: (l: string) => void) => {
      onLine("Downloading");
      onLine("Installed 2.1.40");
      return ok(INSTALL.command);
    });
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL]);
    expect(ipc.runAgentSyncStep).toHaveBeenCalledWith(
      expect.stringMatching(/^[0-9a-f-]+$/),
      "forge",
      { agent: "claude", action: "install", rule: "pinned", version: "2.1.40" },
      expect.any(Function),
    );
    expect(run().steps[0]).toMatchObject({ status: "done", lastLine: "Installed 2.1.40" });
    expect(run().profileName).toBe("Workstation");
    expect(run().finishedAt).toBeDefined();
  });

  it("keeps going after a failure and records its cause, command and output", async () => {
    ipc.runAgentSyncStep
      .mockResolvedValueOnce({ command: INSTALL.command, exitCode: 127, timedOut: false, output: "bash: curl: command not found" })
      .mockResolvedValueOnce(ok(OPENCODE.command));
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL, OPENCODE]);
    expect(run().steps[0]).toMatchObject({
      status: "failed",
      error: "Exited with status 127",
      command: INSTALL.command,
      output: "bash: curl: command not found",
    });
    expect(run().steps[1].status).toBe("done");
  });

  it("names a timeout and a step that could not start", async () => {
    ipc.runAgentSyncStep
      .mockResolvedValueOnce({ command: INSTALL.command, exitCode: null, timedOut: true, output: "" })
      .mockRejectedValueOnce("ssh: connect to host forge port 22: Connection refused");
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL, OPENCODE]);
    expect(run().steps[0]).toMatchObject({ status: "failed", error: "Stopped after 15 minutes without finishing" });
    expect(run().steps[1]).toMatchObject({
      status: "failed",
      error: "ssh: connect to host forge port 22: Connection refused",
      command: OPENCODE.command,
    });
  });

  it("turns the auto-updater off in each account and records who owns the setting", async () => {
    ipc.setClaudeAutoUpdater.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await useMachineSync.getState().start("local", undefined, "Workstation", [AUTO_OFF]);
    expect(ipc.setClaudeAutoUpdater).toHaveBeenNthCalledWith(1, undefined, "", true);
    expect(ipc.setClaudeAutoUpdater).toHaveBeenNthCalledWith(2, undefined, "/w", true);
    expect(owners.setAutoUpdaterOwner).toHaveBeenCalledWith("local", "", "atelier");
    expect(owners.setAutoUpdaterOwner).toHaveBeenCalledWith("local", "/w", "user");
    expect(useMachineSync.getState().runs.local.steps[0].status).toBe("done");
  });

  it("forgets ownership once the auto-updater is back on", async () => {
    ipc.setClaudeAutoUpdater.mockResolvedValue(true);
    const on: SyncStep = { ...AUTO_OFF, disable: false, configDirs: [""] } as SyncStep;
    await useMachineSync.getState().start("forge", "forge", "Workstation", [on]);
    expect(ipc.setClaudeAutoUpdater).toHaveBeenCalledWith("forge", "", false);
    expect(owners.setAutoUpdaterOwner).toHaveBeenCalledWith("forge", "", null);
  });

  it("fails the auto-updater step when a settings file can't be written", async () => {
    ipc.setClaudeAutoUpdater.mockRejectedValue({ code: "parse_error", message: "settings.json is not valid JSON" });
    await useMachineSync.getState().start("forge", "forge", "Workstation", [AUTO_OFF]);
    expect(run().steps[0]).toMatchObject({ status: "failed", error: "settings.json is not valid JSON" });
  });
});

describe("connector steps", () => {
  it("run after the agents through the connector runner, with the structured request", async () => {
    const order: string[] = [];
    ipc.runAgentSyncStep.mockImplementation(async () => {
      order.push("agent");
      return ok(INSTALL.command);
    });
    ipc.runConnectorSyncStep.mockImplementation(async (_id, _host, _req, onLine: (l: string) => void) => {
      order.push("connector");
      onLine("Added stdio MCP server playwright to user config");
      return ok("claude 'mcp' 'add-json' 'playwright' '-' '--scope' 'user' < JSON on stdin");
    });
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL, PLAYWRIGHT]);
    expect(order).toEqual(["agent", "connector"]);
    expect(ipc.runConnectorSyncStep).toHaveBeenCalledWith(
      expect.stringMatching(/^[0-9a-f-]+$/),
      "forge",
      { connector: PLAYWRIGHT.kind === "connector" && PLAYWRIGHT.connector, accounts: [{ configDir: "", replace: false }], claudeVersion: "2.1.400" },
      expect.any(Function),
    );
    expect(run().steps[1]).toMatchObject({ status: "done", lastLine: "Added stdio MCP server playwright to user config" });
  });

  it("records a connector failure like any other", async () => {
    ipc.runConnectorSyncStep.mockRejectedValue("GITHUB_TOKEN of github is not in the keychain.");
    await useMachineSync.getState().start("forge", "forge", "Workstation", [PLAYWRIGHT]);
    expect(run().steps[0]).toMatchObject({
      status: "failed",
      command: PLAYWRIGHT.command,
      error: "GITHUB_TOKEN of github is not in the keychain.",
    });
  });
});

describe("cancelRemaining", () => {
  it("cancels the queued steps but lets the running one finish", async () => {
    let finish: (v: unknown) => void = () => {};
    ipc.runAgentSyncStep.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    const running = useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL, OPENCODE]);
    await vi.waitFor(() => expect(run().steps[0].status).toBe("running"));
    useMachineSync.getState().cancelRemaining("forge");
    finish(ok(INSTALL.command));
    await running;
    expect(run().steps.map((s) => s.status)).toEqual(["done", "cancelled"]);
    expect(ipc.runAgentSyncStep).toHaveBeenCalledTimes(1);
  });
});

describe("retryFailed", () => {
  it("runs the failed steps again and keeps the ones that succeeded", async () => {
    ipc.runAgentSyncStep
      .mockResolvedValueOnce(ok(INSTALL.command))
      .mockResolvedValueOnce({ command: OPENCODE.command, exitCode: 1, timedOut: false, output: "" })
      .mockResolvedValueOnce(ok(OPENCODE.command));
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL, OPENCODE]);
    await useMachineSync.getState().retryFailed("forge", "forge");
    expect(ipc.runAgentSyncStep).toHaveBeenCalledTimes(3);
    expect(run().steps.map((s) => s.status)).toEqual(["done", "done"]);
    expect(run().steps[1].error).toBeUndefined();
  });

  it("runs only the named failed step again", async () => {
    ipc.runAgentSyncStep.mockResolvedValue({ command: "x", exitCode: 1, timedOut: false, output: "" });
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL, OPENCODE]);
    ipc.runAgentSyncStep.mockClear();
    ipc.runAgentSyncStep.mockResolvedValue(ok(OPENCODE.command));
    await useMachineSync.getState().retryFailed("forge", "forge", "agent:opencode");
    expect(ipc.runAgentSyncStep).toHaveBeenCalledTimes(1);
    expect(run().steps.map((s) => s.status)).toEqual(["failed", "done"]);
  });
});

describe("dismiss", () => {
  it("forgets a finished run", async () => {
    ipc.runAgentSyncStep.mockResolvedValue(ok(INSTALL.command));
    await useMachineSync.getState().start("forge", "forge", "Workstation", [INSTALL]);
    useMachineSync.getState().dismiss("forge");
    expect(useMachineSync.getState().runs.forge).toBeUndefined();
  });
});

describe("setDriftCount", () => {
  it("remembers each machine's drift for the list", () => {
    useMachineSync.getState().setDriftCount("forge", 3);
    expect(useMachineSync.getState().driftCounts).toEqual({ forge: 3 });
    useMachineSync.getState().setDriftCount("forge", null);
    expect(useMachineSync.getState().driftCounts).toEqual({});
  });
});

describe("syncSummary", () => {
  const steps = (statuses: string[]) =>
    statuses.map((status, i) => ({ step: { ...INSTALL, id: `s${i}`, title: `Step ${i}` }, status })) as never;

  it("counts progress while running", () => {
    expect(syncSummary({ profileName: "W", startedAt: 0, steps: steps(["done", "running", "queued"]) })).toEqual({
      state: "running",
      current: 2,
      total: 3,
      failed: 0,
    });
  });

  it("reports the failures once finished", () => {
    expect(syncSummary({ profileName: "W", startedAt: 0, finishedAt: 1, steps: steps(["done", "failed"]) })).toEqual({
      state: "failed",
      current: 2,
      total: 2,
      failed: 1,
    });
    expect(syncSummary({ profileName: "W", startedAt: 0, finishedAt: 1, steps: steps(["done", "cancelled"]) })).toMatchObject({
      state: "done",
    });
  });
});
