import { describe, it, expect } from "vitest";
import { machineDefaults } from "./machineDefaults";

const local = { defaultAgentId: "claude" as const, localWorkspaceRoot: "/home/me/src" };

describe("machineDefaults", () => {
  it("uses the local settings for this machine", () => {
    expect(machineDefaults(undefined, [], local)).toEqual({ agentId: "claude", workspaceRoot: "/home/me/src" });
  });

  it("uses a host's own defaults", () => {
    const hosts = [{ alias: "forge", defaultAgentId: "opencode" as const, workspaceRoot: "~/work" }];
    expect(machineDefaults("forge", hosts, local)).toEqual({ agentId: "opencode", workspaceRoot: "~/work" });
  });

  it("falls back to the global default agent and no root for a host without its own", () => {
    expect(machineDefaults("forge", [{ alias: "forge" }], local)).toEqual({ agentId: "claude", workspaceRoot: undefined });
  });

  it("treats an unknown host like a host without defaults", () => {
    expect(machineDefaults("gone", [], local)).toEqual({ agentId: "claude", workspaceRoot: undefined });
  });
});
