import { describe, it, expect } from "vitest";
import { shouldMarkAgentSessionStarted } from "@/lib/agentSession";
import type { Session } from "@/lib/workspaceTypes";

function makeSession(overrides: Partial<Session> = {}): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

describe("shouldMarkAgentSessionStarted", () => {
  it("is true for an agent-kind session that has never started", () => {
    expect(shouldMarkAgentSessionStarted(makeSession())).toBe(true);
  });

  it("is false once agentSessionStarted is already true", () => {
    expect(shouldMarkAgentSessionStarted(makeSession({ agentSessionStarted: true }))).toBe(false);
  });

  it("is false for a non-agent session kind", () => {
    expect(shouldMarkAgentSessionStarted(makeSession({ kind: "terminal" }))).toBe(false);
  });
});
