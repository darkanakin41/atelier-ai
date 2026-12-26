import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import { agentPairs, folderPair, liveAgentWorkspaces, partnersOf, readSharedChanges, viewFrom } from "./sharedChanges";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

function workspace(id: string, folder: string, extra: Partial<Workspace> = {}): Workspace {
  return { id, type: "workbench", name: id, folder, projectId: "p1", agentId: "claude", createdAt: 0, sessionCount: 1, ...extra };
}

function layout(kind: string, status: string): WorkspaceLayout {
  return { root: { id: "l", type: "leaf", session: { sessionId: "s", kind, status } }, activeSessionId: "s" } as WorkspaceLayout;
}

beforeEach(() => mockInvoke.mockReset());

describe("readSharedChanges", () => {
  it("reads two local folders", () => {
    void readSharedChanges(folderPair("/b", "/a"));
    expect(mockInvoke).toHaveBeenCalledWith("read_shared_changes", { left: "/a", right: "/b" });
  });

  it("reads two folders of one remote machine", () => {
    void readSharedChanges(folderPair("/a", "/b", "box"));
    expect(mockInvoke).toHaveBeenCalledWith("read_remote_shared_changes", { left: "/a", right: "/b", host: "box" });
  });
});

it("gives a pair one key from both sides, and another key on another machine", () => {
  expect(folderPair("/a", "/b")).toEqual(folderPair("/b", "/a"));
  expect(folderPair("/a", "/b").key).not.toBe(folderPair("/a", "/b", "box").key);
});

it("keeps the workspaces with an agent that still runs", () => {
  const all = ["working", "idle", "exited", "terminal", "closed"].map((id) => workspace(id, `/${id}`));
  const layouts = {
    working: layout("agent", "working"),
    idle: layout("agent", "idle"),
    exited: layout("agent", "exited"),
    terminal: layout("terminal", "idle"),
  };
  expect(liveAgentWorkspaces(all, layouts).map((w) => w.id)).toEqual(["working", "idle"]);
});

describe("pairs", () => {
  const own = workspace("own", "/own");
  const others = [
    workspace("other", "/other"),
    workspace("same-folder", "/own"),
    workspace("project", "/project", { projectId: "p2" }),
    workspace("machine", "/machine", { remoteHost: "box" }),
  ];

  it("pairs agents of one project and machine that work in separate folders", () => {
    expect(agentPairs([own, others[0]]).map((p) => [p.left.id, p.right.id])).toEqual([["own", "other"]]);
    for (const other of others.slice(1)) expect(agentPairs([own, other])).toEqual([]);
  });

  it("finds the partners of the folder on screen", () => {
    expect(partnersOf([own, ...others], "own", "/own")).toEqual([{ other: others[0], folders: folderPair("/own", "/other") }]);
    expect(partnersOf([own, others[0]], "own", "/own/second root")[0].folders).toEqual(folderPair("/own/second root", "/other"));
    expect(partnersOf(others, "own", "/own")).toEqual([]);
  });
});

it("shows a shared file from the side of the folder on screen", () => {
  const pair = folderPair("/a", "/b");
  const file = { leftPath: "old.ts", rightPath: "new.ts", overlaps: true };
  const changes = { leftBranch: "main", rightBranch: null, files: [file] };
  expect(viewFrom("/a", pair, changes, file, "B")).toMatchObject({ path: "old.ts", otherPath: "new.ts", otherFolder: "/b", otherBranch: null });
  expect(viewFrom("/b", pair, changes, file, "A")).toMatchObject({ path: "new.ts", otherPath: "old.ts", otherFolder: "/a", otherBranch: "main" });
});
