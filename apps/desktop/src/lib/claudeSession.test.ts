import { describe, it, expect } from "vitest";
import { resolveClaudeSessionArg, shouldMarkClaudeSessionStarted } from "./claudeSession";
import type { Session } from "@/lib/workspaceTypes";

function makeSession(overrides?: Partial<Session>): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

describe("resolveClaudeSessionArg", () => {
  it("is undefined for an older Pi pane, whose conversation has another id", () => {
    expect(resolveClaudeSessionArg(makeSession({ kind: "agent", claudeSessionId: "a", agentSessionStarted: true }))).toBeUndefined();
  });

  it("returns undefined for a non-agent session", () => {
    expect(resolveClaudeSessionArg(makeSession({ kind: "terminal" }))).toBeUndefined();
  });

  it("returns undefined for an agent session with no claudeSessionId", () => {
    expect(resolveClaudeSessionArg(makeSession({ kind: "agent", claudeSessionId: undefined }))).toBeUndefined();
  });

  it("returns resume: false for a session not yet started", () => {
    const result = resolveClaudeSessionArg(makeSession({ claudeSessionId: "id-1", claudeSessionStarted: undefined }));
    expect(result).toEqual({ id: "id-1", resume: false });
  });

  it("returns resume: true for a session already started", () => {
    const result = resolveClaudeSessionArg(makeSession({ claudeSessionId: "id-1", claudeSessionStarted: true }));
    expect(result).toEqual({ id: "id-1", resume: true });
  });
});

describe("shouldMarkClaudeSessionStarted", () => {
  it("is false for a non-agent session", () => {
    expect(shouldMarkClaudeSessionStarted(makeSession({ kind: "terminal", claudeSessionId: "id-1" }))).toBe(false);
  });

  it("is false when there is no claudeSessionId", () => {
    expect(shouldMarkClaudeSessionStarted(makeSession({ claudeSessionId: undefined }))).toBe(false);
  });

  it("is false when already started", () => {
    expect(shouldMarkClaudeSessionStarted(makeSession({ claudeSessionId: "id-1", claudeSessionStarted: true }))).toBe(false);
  });

  it("is true for an agent session with a claudeSessionId not yet started", () => {
    expect(shouldMarkClaudeSessionStarted(makeSession({ claudeSessionId: "id-1", claudeSessionStarted: undefined }))).toBe(true);
  });
});
