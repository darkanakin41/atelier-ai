import { describe, it, expect } from "vitest";
import { hasRunningAgents, runningAgentsInCheckout } from "./runningAgents";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import type { SessionStatus } from "@/lib/sessionStatus";
import type { Workspace } from "@/store/workspaces";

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

describe("runningAgentsInCheckout", () => {
  type Pane = { kind?: string; status?: SessionStatus; liveCwd?: string };
  const names = (checkout: Partial<Parameters<typeof runningAgentsInCheckout>[0]>, ...entries: (Partial<Workspace> & { pane?: Pane })[]) => {
    const workspaces = entries.map((entry, i) => ({ id: `w${i}`, name: entry.folder, ...entry })) as Workspace[];
    const layouts = Object.fromEntries(
      entries.map(({ pane }, i) => [`w${i}`, { root: { id: "n", type: "leaf", session: { sessionId: "s", kind: "agent", status: "working", ...pane } } }]),
    ) as unknown as Record<string, WorkspaceLayout>;
    return runningAgentsInCheckout({ folder: "/repo", repoPrefix: "", worktrees: [], ...checkout }, workspaces, layouts).map((w) => w.name);
  };

  it("finds agents of every workspace on the same folder or a subfolder", () => {
    expect(names({}, { folder: "/repo" }, { folder: "/repo/api" }, { folder: "/repo-2" }, { folder: "/other" })).toEqual(["/repo", "/repo/api"]);
  });

  it("covers the whole repository when the folder is a subfolder of it", () => {
    expect(names({ folder: "/repo/web", repoPrefix: "web/" }, { folder: "/repo" }, { folder: "/repo/api" })).toEqual(["/repo", "/repo/api"]);
  });

  it("keeps hosts apart", () => {
    const entries = [{ folder: "/repo", name: "local" }, { folder: "/repo", name: "remote", remoteHost: "box" }];
    expect(names({}, ...entries)).toEqual(["local"]);
    expect(names({ remoteHost: "box" }, ...entries)).toEqual(["remote"]);
  });

  it("counts an agent's secondary folders and live directory", () => {
    expect(names({}, { folder: "/a", folders: ["/repo"] }, { folder: "/b", pane: { liveCwd: "/repo/api" } })).toEqual(["/a", "/b"]);
  });

  it("leaves out agents in a linked worktree nested in the checkout, but not from inside that worktree", () => {
    const entries = [{ folder: "/repo" }, { folder: "/repo/.worktrees/x/api" }];
    const nested = { path: "/repo/.worktrees/x", branch: "x", isMain: false };
    expect(names({ worktrees: [nested] }, ...entries)).toEqual(["/repo"]);
    const main = { path: "/repo", branch: "main", isMain: true };
    expect(names({ folder: "/repo/.worktrees/x", worktrees: [main] }, ...entries)).toEqual(["/repo/.worktrees/x/api"]);
  });

  it("counts agents that work or wait on a prompt, not the others nor plain terminals", () => {
    const statuses = (["working", "blocked", "done", "idle", "exited"] as const).map((status) => ({ folder: "/repo", name: status, pane: { status } }));
    expect(names({}, ...statuses, { folder: "/repo", name: "shell", pane: { kind: "terminal" } })).toEqual(["working", "blocked"]);
  });
});
