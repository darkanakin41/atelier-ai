import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import { agentFolders, agentPairs, folderPair, partnersOf, readSharedChanges, renamedPaths, viewFrom, type AgentFolder } from "./sharedChanges";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

function workspace(id: string, folder: string, extra: Partial<Workspace> = {}): Workspace {
  return { id, type: "workbench", name: id, folder, projectId: "p1", agentId: "claude", createdAt: 0, sessionCount: 1, ...extra };
}

function layout(...sessions: [kind: string, status: string, name?: string][]): WorkspaceLayout {
  const children = sessions.map(([kind, status, name], i) => ({ id: `l${i}`, type: "leaf", session: { sessionId: `s${i}`, kind, status, name } }));
  return { root: { id: "root", type: "split", direction: "horizontal", children, sizes: [] }, activeSessionId: "s0" } as unknown as WorkspaceLayout;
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

describe("agentFolders", () => {
  it("lists the folders with an agent that still runs", () => {
    const all = ["working", "idle", "exited", "terminal", "closed"].map((id) => workspace(id, `/${id}`));
    const layouts = {
      working: layout(["agent", "working"]),
      idle: layout(["agent", "idle"]),
      exited: layout(["agent", "exited"]),
      terminal: layout(["terminal", "idle"]),
    };
    expect(agentFolders(all, layouts).map((f) => f.folder)).toEqual(["/working", "/idle"]);
  });

  it("is named after its only agent, or else after its workspace", () => {
    const names = (...sessions: Parameters<typeof layout>) => agentFolders([workspace("billing", "/a")], { billing: layout(...sessions) })[0].name;
    expect(names(["agent", "idle", "Fix webhooks"], ["terminal", "idle", "logs"], ["agent", "exited", "Old"])).toBe("Fix webhooks");
    expect(names(["agent", "idle"])).toBe("billing");
    expect(names(["agent", "idle", "One"], ["agent", "idle", "Two"])).toBe("billing");
  });

  it("is one folder for all the workspaces that share it", () => {
    const agent = layout(["agent", "idle", "Agent"]);
    const all = [workspace("a", "/same"), workspace("b", "/same"), workspace("far", "/same", { remoteHost: "box" })];
    const folders = agentFolders(all, { a: agent, b: agent, far: agent });
    expect(folders.map(({ name, workspaceIds }) => [name, workspaceIds])).toEqual([["a / b", ["a", "b"]], ["Agent", ["far"]]]);
  });
});

describe("pairs", () => {
  const agents = (id: string, folder: string, extra: Partial<AgentFolder> = {}): AgentFolder => ({ folder, projectId: "p1", workspaceIds: [id], name: id, ...extra });
  const own = agents("own", "/own");
  const others = [agents("other", "/other"), agents("project", "/project", { projectId: "p2" }), agents("machine", "/machine", { host: "box" })];

  it("pairs agents of one project and machine that work in separate folders", () => {
    expect(agentPairs([own, others[0]]).map((p) => [p.left.name, p.right.name])).toEqual([["own", "other"]]);
    for (const other of others.slice(1)) expect(agentPairs([own, other])).toEqual([]);
  });

  it("finds the partners of the folder on screen", () => {
    expect(partnersOf([own, ...others], "own", "/own")).toEqual([{ other: others[0], folders: folderPair("/own", "/other") }]);
    expect(partnersOf([own, others[0]], "own", "/own/second root")[0].folders).toEqual(folderPair("/own/second root", "/other"));
    expect(partnersOf([own, others[0]], "own", "/other")).toEqual([]);
    expect(partnersOf(others, "own", "/own")).toEqual([]);
  });
});

it("gives the other path of each renamed file, from either side", () => {
  const pair = folderPair("/a", "/b");
  const files = [
    { leftPath: "same.ts", rightPath: "same.ts", overlaps: true },
    { leftPath: "old.ts", rightPath: "new.ts", overlaps: true },
  ];
  const changes = { base: "0", leftBranch: null, rightBranch: null, files };
  expect([...renamedPaths("/a", pair, changes)]).toEqual([["old.ts", "new.ts"]]);
  expect([...renamedPaths("/b", pair, changes)]).toEqual([["new.ts", "old.ts"]]);
  expect(renamedPaths("/a", pair, undefined).size).toBe(0);
});

it("shows a shared file from the side of the folder on screen", () => {
  const pair = folderPair("/a", "/b");
  const file = { leftPath: "old.ts", rightPath: "new.ts", overlaps: true };
  const changes = { base: "0", leftBranch: "main", rightBranch: null, files: [file] };
  expect(viewFrom("/a", pair, changes, file, "B")).toMatchObject({ path: "old.ts", otherPath: "new.ts", otherFolder: "/b", otherBranch: null });
  expect(viewFrom("/b", pair, changes, file, "A")).toMatchObject({ path: "new.ts", otherPath: "old.ts", otherFolder: "/a", otherBranch: "main" });
});
