import { describe, it, expect, vi, beforeEach } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { AGENTS } from "@/lib/agents";
import { useAgentAvailability, agentAvailabilityDisplay, isAgentAvailable, availableAgentIds } from "./agentAvailability";

describe("useAgentAvailability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAgentAvailability.setState({ availability: {}, checked: false });
  });

  it("checks every agent's binary and records availability, including agents added later (codex)", async () => {
    invoke.mockImplementation((_cmd: string, args: { name: string }) =>
      Promise.resolve(args.name === "claude"),
    );
    await useAgentAvailability.getState().checkAvailability();
    const state = useAgentAvailability.getState();
    expect(state.availability.claude).toBe(true);
    expect(state.availability.opencode).toBe(false);
    expect(state.availability.codex).toBe(false);
    expect(state.checked).toBe(true);
    expect(invoke).toHaveBeenCalledWith("check_agent_binary", { name: "claude" });
    expect(invoke).toHaveBeenCalledWith("check_agent_binary", { name: "opencode" });
    expect(invoke).toHaveBeenCalledWith("check_agent_binary", { name: "codex" });
  });

  it("treats a rejected check as unavailable rather than throwing", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    await expect(useAgentAvailability.getState().checkAvailability()).resolves.toBeUndefined();
    const state = useAgentAvailability.getState();
    expect(state.availability.claude).toBe(false);
    expect(state.availability.opencode).toBe(false);
    expect(state.availability.codex).toBe(false);
    expect(state.checked).toBe(true);
  });

  it("does not re-invoke once already checked", async () => {
    invoke.mockResolvedValue(true);
    await useAgentAvailability.getState().checkAvailability();
    expect(invoke).toHaveBeenCalledTimes(Object.keys(AGENTS).length);
    const callsAfterFirstCheck = invoke.mock.calls.length;
    await useAgentAvailability.getState().checkAvailability();
    expect(invoke).toHaveBeenCalledTimes(callsAfterFirstCheck);
  });

  it("recheck clears the checked flag and re-invokes every agent's binary check (#477)", async () => {
    invoke.mockResolvedValue(false);
    await useAgentAvailability.getState().checkAvailability();
    expect(invoke).toHaveBeenCalledTimes(Object.keys(AGENTS).length);

    invoke.mockClear();
    invoke.mockResolvedValue(true);
    await useAgentAvailability.getState().recheck();

    expect(invoke).toHaveBeenCalledTimes(Object.keys(AGENTS).length);
    const state = useAgentAvailability.getState();
    expect(state.checked).toBe(true);
    expect(state.availability.claude).toBe(true);
  });
});

describe("isAgentAvailable", () => {
  it("treats an unrecorded agent as available (no startup flash before the check resolves)", () => {
    expect(isAgentAvailable({}, "claude")).toBe(true);
  });

  it("treats an agent explicitly marked available as available", () => {
    expect(isAgentAvailable({ claude: true }, "claude")).toBe(true);
  });

  it("treats an agent explicitly marked unavailable as unavailable", () => {
    expect(isAgentAvailable({ claude: false }, "claude")).toBe(false);
  });
});

describe("agentAvailabilityDisplay", () => {
  it("returns the plain label, enabled, with no title when available", () => {
    expect(agentAvailabilityDisplay("Claude Code", true)).toEqual({
      label: "Claude Code",
      disabled: false,
    });
  });

  it("appends a not-installed suffix, disables, and sets a title when unavailable", () => {
    expect(agentAvailabilityDisplay("Claude Code", false)).toEqual({
      label: "Claude Code (not installed)",
      disabled: true,
      title: "Claude Code not installed",
    });
  });
});

describe("availableAgentIds", () => {
  it("lists every agent before the install check has run", () => {
    expect(availableAgentIds({})).toEqual(Object.keys(AGENTS));
  });

  it("drops agents whose binary was not found", () => {
    expect(availableAgentIds({ claude: false, opencode: true, codex: false, pi: false })).toEqual(["opencode"]);
  });

  it("returns an empty list when nothing is installed", () => {
    expect(availableAgentIds({ claude: false, opencode: false, codex: false, pi: false })).toEqual([]);
  });
});
