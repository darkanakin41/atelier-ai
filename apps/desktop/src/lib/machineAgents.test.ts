import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { detectMachineAgents, installedAgentsSummary, machineAgentRows } from "./machineAgents";

beforeEach(() => {
  invoke.mockReset();
});

describe("detectMachineAgents", () => {
  it("asks for every known agent binary on a remote host", async () => {
    invoke.mockResolvedValue({ os: null, arch: null, agents: [] });
    await detectMachineAgents("forge");
    expect(invoke).toHaveBeenCalledWith("detect_machine_agents", {
      host: "forge",
      binaries: ["claude", "opencode", "codex", "pi"],
    });
  });

  it("passes a null host for this machine", async () => {
    invoke.mockResolvedValue({ os: null, arch: null, agents: [] });
    await detectMachineAgents(undefined);
    expect(invoke).toHaveBeenCalledWith("detect_machine_agents", expect.objectContaining({ host: null }));
  });
});

describe("machineAgentRows", () => {
  it("lists every agent in catalog order with what was found", () => {
    const rows = machineAgentRows({
      os: null,
      arch: null,
      agents: [
        { binary: "opencode", path: "/home/dev/.opencode/bin/opencode", version: "0.15.2" },
        { binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.40" },
      ],
    });
    expect(rows.map((r) => r.id)).toEqual(["claude", "opencode", "codex", "pi"]);
    expect(rows[0]).toEqual({
      id: "claude",
      label: "Claude Code",
      binary: "claude",
      path: "/home/dev/.local/bin/claude",
      version: "2.1.40",
      installed: true,
    });
    expect(rows[2]).toMatchObject({ id: "codex", installed: false, path: null, version: null });
  });

  it("counts an agent with a path but no readable version as installed", () => {
    const rows = machineAgentRows({ os: null, arch: null, agents: [{ binary: "pi", path: "/usr/bin/pi", version: null }] });
    expect(rows.find((r) => r.id === "pi")).toMatchObject({ installed: true, version: null });
  });
});

describe("installedAgentsSummary", () => {
  const report = (agents: { binary: string; path: string | null; version: string | null }[]) =>
    machineAgentRows({ os: null, arch: null, agents });

  it("leads with the first installed agent and lists each with its version", () => {
    expect(
      installedAgentsSummary(
        report([
          { binary: "claude", path: "/c", version: "2.1.40" },
          { binary: "opencode", path: "/o", version: null },
        ]),
      ),
    ).toEqual({ value: "Claude Code", detail: "Claude Code 2.1.40 · OpenCode" });
  });

  it("says none were found", () => {
    expect(installedAgentsSummary(report([]))).toEqual({ value: "None found" });
  });
});
