import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { useMachineDrift } from "./useMachineDrift";
import { useMachineProfiles } from "@/store/machineProfiles";
import { useMachineSync } from "@/store/machineSync";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import type { MachineAgents } from "@/lib/machineAgents";
import { emptyConnector } from "@/lib/connectors";

const REPORT: MachineAgents = {
  os: "Ubuntu 24.04",
  arch: "x86_64",
  agents: [
    { binary: "claude", path: "/home/dev/.local/bin/claude", version: "2.1.31" },
    { binary: "codex", path: "/usr/bin/codex", version: "0.46.0" },
  ],
};

beforeEach(() => {
  useMachineProfiles.setState({
    profiles: [
      {
        id: "p1",
        name: "Workstation",
        description: "",
        agents: [{ agentId: "claude", rule: { kind: "pinned", version: "2.1.40" } }],
        connectors: [{ name: "playwright" }],
      },
    ],
    assignments: { forge: "p1" },
    autoUpdater: { forge: { "": "user" } },
    connectors: [{ ...emptyConnector(), name: "playwright", command: "npx" }],
  });
  useMachineSync.setState({ runs: {}, driftCounts: {} });
  useClaudeAccounts.setState({ profiles: { forge: [{ id: "a1", label: "Work", configDir: "/home/dev/.claude-work" }] } });
});

describe("useMachineDrift", () => {
  it("compares the machine's report with its profile across every Claude account", () => {
    const { result } = renderHook(() => useMachineDrift("forge", REPORT));
    expect(result.current.profile?.name).toBe("Workstation");
    expect(result.current.items).toEqual([
      { kind: "version", agentId: "claude", rule: { kind: "pinned", version: "2.1.40" }, installed: "2.1.31", manual: false },
      { kind: "auto-updater", disable: true, configDirs: ["/home/dev/.claude-work"] },
      { kind: "extra", agentId: "codex", version: "0.46.0" },
    ]);
    expect(result.current.steps.map((s) => s.id)).toEqual(["agent:claude", "auto-updater"]);
    expect(useMachineSync.getState().driftCounts).toEqual({ forge: 3 });
    expect(result.current.accountDirs).toEqual(["", "/home/dev/.claude-work"]);
  });

  it("adds the connectors once they were read", () => {
    const connectors = [
      { configDir: "", servers: [], error: null },
      { configDir: "/home/dev/.claude-work", servers: [], error: null },
    ];
    const { result } = renderHook(() => useMachineDrift("forge", REPORT, connectors));
    expect(result.current.items.map((i) => i.kind)).toEqual(["version", "connector", "auto-updater", "extra"]);
    expect(result.current.steps.map((s) => s.id)).toEqual(["agent:claude", "connector:playwright", "auto-updater"]);
  });

  it("has no drift and no count before the agents are known or without a profile", () => {
    const { result: unknown } = renderHook(() => useMachineDrift("forge", undefined));
    expect(unknown.current.items).toEqual([]);
    expect(useMachineSync.getState().driftCounts).toEqual({});

    useMachineSync.setState({ driftCounts: { local: 2 } });
    const { result: noProfile } = renderHook(() => useMachineDrift(undefined, REPORT));
    expect(noProfile.current.profile).toBeUndefined();
    expect(noProfile.current.items).toEqual([]);
    expect(useMachineSync.getState().driftCounts).toEqual({});
  });
});
