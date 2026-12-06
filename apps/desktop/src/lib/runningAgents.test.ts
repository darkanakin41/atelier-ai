import { describe, it, expect } from "vitest";
import { hasRunningAgents } from "./runningAgents";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import type { SessionStatus } from "@/lib/sessionStatus";

const layoutWith = (...statuses: SessionStatus[]) =>
  ({
    root: {
      id: "split",
      type: "split",
      direction: "horizontal",
      children: statuses.map((status, i) => ({ id: `n${i}`, type: "leaf", session: { sessionId: `s${i}`, status } })),
    },
  }) as unknown as WorkspaceLayout;

describe("hasRunningAgents", () => {
  it("is false without any workspace", () => {
    expect(hasRunningAgents({})).toBe(false);
  });

  it("is false for a workspace without panes", () => {
    expect(hasRunningAgents({ w: { root: null } as unknown as WorkspaceLayout })).toBe(false);
  });

  it("is false when every session is idle or done", () => {
    expect(hasRunningAgents({ w: layoutWith("idle", "done") })).toBe(false);
  });

  it.each(["working", "blocked"] as const)("is true when a session is %s", (status) => {
    expect(hasRunningAgents({ a: layoutWith("idle"), b: layoutWith("idle", status) })).toBe(true);
  });
});
