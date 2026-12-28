import { checkKey } from "@/lib/projectCheck";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

import {
  collectFinishedSessions,
  foldersToRead,
  isToReview,
  sessionChanges,
  takeFinishedSession,
  type FolderChanges,
} from "./finishedSessions";
import { collectLeaves } from "@/lib/paneTree";
import { useWorkspaces, type Workspace, type WorkspaceLayout } from "@/store/workspaces";
import { makeFinishedSession } from "@/test/finishedSessionFixtures";
import type { Session } from "@/lib/workspaceTypes";
import type { RestorableLayout } from "@/lib/sessionRestore";

const ws = (id: string, extra: Partial<Workspace> = {}): Workspace => ({
  id, type: "workbench", name: id, folder: `/src/${id}`, agentId: "claude", projectId: "p1", createdAt: 0, sessionCount: 1, ...extra,
});
const pane = (name: string, extra: Partial<Session> = {}): Session => ({
  sessionId: `s-${name}`, kind: "agent", status: "done", name, scrollbackId: `sb-${name}`, ...extra,
});
const layout = (...sessions: Session[]): WorkspaceLayout => ({
  root: {
    id: "root", type: "split", direction: "horizontal", sizes: sessions.map(() => 1 / sessions.length),
    children: sessions.map((session) => ({ id: session.sessionId, type: "leaf", session })),
  },
  activeSessionId: "",
});
const blueprint = (name: string, finishedAt?: number): RestorableLayout => ({
  root: { type: "leaf", kind: "agent", name, scrollbackId: `sb-${name}`, finishedAt },
  activeIndex: 0,
});
const collect = (
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  restorable: Record<string, RestorableLayout> = {},
  activeRoots: Record<string, string> = {},
) => collectFinishedSessions({ workspaces, layouts, restorable, activeRoots, projectNameById: new Map([["p1", "atelier"]]) });

describe("collectFinishedSessions", () => {
  it("lists open and not yet opened workspaces, the latest first", () => {
    const rows = collect(
      [ws("a", { remoteHost: "forge" }), ws("b")],
      { a: layout(pane("old", { finishedAt: 1, status: "idle" }), pane("never")), b: { root: null, activeSessionId: "" } },
      { b: blueprint("new", 2) },
    );
    expect(rows.map((r) => r.sessionName)).toEqual(["new", "old"]);
    expect(rows[1]).toMatchObject({ machine: "forge", projectName: "atelier", seen: true, scrollbackId: "sb-old" });
    expect(rows[0]).toMatchObject({ machine: "This machine", seen: false });
  });

  it("leaves an agent that needs you to the Live table, and keeps one that exited", () => {
    expect(isToReview(pane("a", { finishedAt: 1, status: "blocked" }))).toBe(false);
    expect(isToReview(pane("a", { finishedAt: 1, status: "exited" }))).toBe(true);
  });

  it("names the other agents of the same folder on the same machine", () => {
    const rows = collect(
      [ws("a", { folder: "/src/x" }), ws("b", { folder: "/src/y", folders: ["/src/x"] }), ws("c", { folder: "/src/x", remoteHost: "forge" })],
      {
        a: layout(pane("one", { finishedAt: 1 }), pane("gone", { status: "exited" }), pane("shell", { kind: "terminal" })),
        b: layout(pane("two", { status: "working" })),
        c: layout(pane("elsewhere")),
      },
    );
    expect(rows[0].sharedWith).toEqual(["two"]);
    // Its check runs in its own first root.
    expect(rows[0].checkSharedWith).toEqual([]);
  });

  it("puts the root that the panel shows first", () => {
    const multi = ws("a", { folder: "/a", folders: ["/a", "/b"] });
    const layouts = { a: layout(pane("one", { finishedAt: 1 })) };
    expect(collect([multi], layouts, {}, { a: "/b" })[0].folders).toEqual(["/b", "/a"]);
    expect(collect([multi], layouts, {}, { a: "/removed" })[0].folders).toEqual(["/a", "/b"]);
  });
});

it("reads each folder once, for the latest agent in it", () => {
  const reads = foldersToRead([
    makeFinishedSession({ finishedAt: 9, folders: ["/a", "/b"] }),
    makeFinishedSession({ finishedAt: 5, folders: ["/a"] }),
    makeFinishedSession({ finishedAt: 1, folders: ["/a"], host: "forge" }),
  ]);
  expect(reads.map(({ host, folder, finishedAt }) => [host, folder, finishedAt])).toEqual([
    [undefined, "/a", 9],
    [undefined, "/b", 9],
    ["forge", "/a", 1],
  ]);
});

describe("sessionChanges", () => {
  const session = makeFinishedSession({ folders: ["/a", "/b"] });
  const ready = (files: number, added: number): FolderChanges => ({ status: "ready", summary: { files, added, removed: 0, entries: [] } });

  it("sums the roots and reviews the first one with changes", () => {
    expect(sessionChanges(session, { [checkKey({ folder: "/a" })]: ready(0, 0), [checkKey({ folder: "/b" })]: ready(2, 7) })).toEqual({
      status: "ready", files: 2, added: 7, removed: 0, root: "/b",
    });
  });

  it("claims nothing until every root was read", () => {
    expect(sessionChanges(session, { [checkKey({ folder: "/a" })]: ready(0, 0) }).status).toBe("reading");
    expect(sessionChanges(session, { [checkKey({ folder: "/a" })]: ready(0, 0), [checkKey({ folder: "/b" })]: { status: "failed" } }).status).toBe("failed");
  });
});

describe("takeFinishedSession", () => {
  beforeEach(() => useWorkspaces.setState({ workspaces: [ws("a")], layouts: {}, restorable: {}, history: [], activeId: undefined }));

  it("opens a workspace kept from before the restart and finds its pane", () => {
    useWorkspaces.setState({ layouts: { a: { root: null, activeSessionId: "" } }, restorable: { a: blueprint("one", 3) } });
    const sessionId = takeFinishedSession(makeFinishedSession({ workspaceId: "a", scrollbackId: "sb-one" }));
    const [leaf] = collectLeaves(useWorkspaces.getState().layouts.a.root);
    expect(sessionId).toBe(leaf.session.sessionId);
    expect(leaf.session.finishedAt).toBeUndefined();
  });

  it("returns nothing when the pane was closed meanwhile", () => {
    expect(takeFinishedSession(makeFinishedSession({ workspaceId: "a", scrollbackId: "gone" }))).toBeUndefined();
  });
});
