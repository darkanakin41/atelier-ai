import { describe, it, expect } from "vitest";
import { sortWorkspaces, attentionSummary, attentionTotal } from "@/lib/workspaceSort";
import type { SessionStatus } from "@/lib/sessionStatus";
import type { Workspace } from "@/store/workspaces";

function makeWs(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: crypto.randomUUID(),
    type: "workbench",
    name: "Project",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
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

  it("falls back to alphabetical name order within the same status tier", () => {
    const zebra = makeWs({ id: "zebra-ws", name: "Zebra", lastOpenedAt: 100 });
    const apple = makeWs({ id: "apple-ws", name: "Apple", lastOpenedAt: 1 });
    const result = sortWorkspaces([zebra, apple], () => "idle");
    expect(result.map((w) => w.id)).toEqual(["apple-ws", "zebra-ws"]);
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

describe("attentionTotal", () => {
  const noBlocked = () => 0;

  it("returns 0 for an empty workspace list", () => {
    expect(attentionTotal([], () => "idle", noBlocked)).toBe(0);
  });

  it("returns 0 when nothing needs attention", () => {
    const workspaces = [makeWs(), makeWs()];
    expect(attentionTotal(workspaces, () => "idle", noBlocked)).toBe(0);
  });

  it("sums a single status across workspaces", () => {
    const workspaces = [makeWs({ id: "a" }), makeWs({ id: "b" })];
    expect(attentionTotal(workspaces, () => "working", noBlocked)).toBe(2);
  });

  it("sums across multiple distinct attention statuses, blocked counting sessions not workspaces", () => {
    const workspaces = [makeWs({ id: "a" }), makeWs({ id: "b" }), makeWs({ id: "c" }), makeWs({ id: "d" })];
    const statusById: Record<string, SessionStatus> = {
      a: "blocked",
      b: "working",
      c: "done",
      d: "exited",
    };
    const blockedCountById: Record<string, number> = { a: 3 };
    const result = attentionTotal(
      workspaces,
      (w) => statusById[w.id],
      (w) => blockedCountById[w.id] ?? 0,
    );
    expect(result).toBe(5);
  });
});
