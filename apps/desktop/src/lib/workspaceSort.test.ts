import { describe, it, expect } from "vitest";
import { sortWorkspaces, attentionSummary } from "@/lib/workspaceSort";
import type { SessionStatus } from "@/lib/sessionStatus";
import type { Workspace } from "@/store/workspaces";

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: crypto.randomUUID(),
    type: "workbench",
    name: "Project",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: 0,
    sessionCount: 0,
    ...overrides,
  };
}

describe("sortWorkspaces", () => {
  it("sorts pinned workspaces before unpinned ones regardless of recency", () => {
    const stale = makeWs({ id: "pinned", pinned: true, lastOpenedAt: 1 });
    const fresh = makeWs({ id: "unpinned", lastOpenedAt: 100 });
    const result = sortWorkspaces([fresh, stale], () => "idle");
    expect(result.map((w) => w.id)).toEqual(["pinned", "unpinned"]);
  });

  it("within the same pin tier, sorts workspaces needing attention first", () => {
    const idle = makeWs({ id: "idle-ws", lastOpenedAt: 100 });
    const blocked = makeWs({ id: "blocked-ws", lastOpenedAt: 1 });
    const statusOf = (w: Workspace): SessionStatus => (w.id === "blocked-ws" ? "blocked" : "idle");
    const result = sortWorkspaces([idle, blocked], statusOf);
    expect(result.map((w) => w.id)).toEqual(["blocked-ws", "idle-ws"]);
  });

  it("falls back to lastOpenedAt (or createdAt) recency within the same status tier", () => {
    const older = makeWs({ id: "older", lastOpenedAt: 1 });
    const newer = makeWs({ id: "newer", lastOpenedAt: 2 });
    const noOpen = makeWs({ id: "no-open", createdAt: 3 });
    const result = sortWorkspaces([older, newer, noOpen], () => "idle");
    expect(result.map((w) => w.id)).toEqual(["no-open", "newer", "older"]);
  });

  it("does not mutate the input array", () => {
    const input = [makeWs({ id: "a" }), makeWs({ id: "b" })];
    const copy = [...input];
    sortWorkspaces(input, () => "idle");
    expect(input).toEqual(copy);
  });
});

describe("attentionSummary", () => {
  const noBlocked = () => 0;

  it("returns an empty string when nothing needs attention", () => {
    const workspaces = [makeWs(), makeWs()];
    expect(attentionSummary(workspaces, () => "idle", noBlocked)).toBe("");
  });

  it("sums blocked *session* counts (not workspace counts) for the blocked label", () => {
    const workspaces = [makeWs({ id: "a" }), makeWs({ id: "b" }), makeWs({ id: "c" }), makeWs({ id: "d" }), makeWs({ id: "e" })];
    const statusById: Record<string, SessionStatus> = {
      a: "blocked",
      b: "blocked",
      c: "working",
      d: "done",
      e: "exited",
    };
    const blockedCountById: Record<string, number> = { a: 2, b: 1 };
    const result = attentionSummary(
      workspaces,
      (w) => statusById[w.id],
      (w) => blockedCountById[w.id] ?? 0,
    );
    expect(result).toBe("3 blocked · 1 running · 1 done");
  });

  it("omits statuses with zero count", () => {
    const workspaces = [makeWs({ id: "a" })];
    const result = attentionSummary(workspaces, () => "working", noBlocked);
    expect(result).toBe("1 running");
  });
});
