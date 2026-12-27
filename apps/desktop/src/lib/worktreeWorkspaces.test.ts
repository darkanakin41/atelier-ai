import { beforeEach, expect, it, vi } from "vitest";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";
import type { Workspace } from "@/store/workspaces";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn().mockResolvedValue(null);
    set = vi.fn().mockResolvedValue(undefined);
    save = vi.fn().mockResolvedValue(undefined);
  },
}));

const { closePanesInWorktree, dropClosedPanes, forgetWorktree, hasBusyAgent, panesInWorktree } = await import("./worktreeWorkspaces");
const { useClosedPanes } = await import("@/store/closedPanes");
const { useWorkspaces } = await import("@/store/workspaces");

const PLACE = { names: ["/repo/wt", "~/link"] };

function open(...entries: (Partial<Workspace> & { id: string; pane?: Partial<Session> })[]) {
  useClosedPanes.setState({ panes: [] });
  useWorkspaces.setState({
    workspaces: entries.map(({ pane: _, ...ws }) => ({ type: "workbench", name: ws.id, agentId: "claude", projectId: "p", createdAt: 1, sessionCount: 1, ...ws }) as Workspace),
    activeId: entries[0].id,
    restorable: {},
    layouts: Object.fromEntries(
      entries.map(({ id, pane }) => [id, { root: makeLeaf({ sessionId: `${id}-s`, kind: "agent", status: "idle", ...pane }), activeSessionId: `${id}-s` }]),
    ),
  });
}

const store = () => useWorkspaces.getState();
const paneOwners = () => panesInWorktree(PLACE, store().workspaces, store().layouts).map((pane) => pane.workspaceId);
const busy = () => hasBusyAgent(PLACE, store().workspaces, store().layouts);

beforeEach(() => vi.clearAllMocks());

it("finds the panes of the folder, by any of its names, on its machine only", () => {
  open(
    { id: "own", folder: "/repo/wt" },
    { id: "link", folder: "~/link/web" },
    { id: "moved", folder: "/repo", pane: { liveCwd: "/repo/wt/src" } },
    { id: "main", folder: "/repo" },
    { id: "beside", folder: "/repo/wt-2" },
    { id: "second", folder: "/api", folders: ["/api", "/repo/wt"] },
    { id: "remote", folder: "/repo/wt", remoteHost: "box" },
  );
  expect(paneOwners()).toEqual(["own", "link", "moved"]);
});

it("is busy while an agent of any workspace on the folder works or needs the user", () => {
  open({ id: "own", folder: "/repo/wt" }, { id: "main", folder: "/repo", pane: { status: "working" } });
  expect(busy()).toBe(false);
  open({ id: "own", folder: "/repo/wt" }, { id: "second", folder: "/api", folders: ["/repo/wt"], pane: { status: "blocked" } });
  expect(busy()).toBe(true);
  open({ id: "link", folder: "~/link", pane: { status: "working" } });
  expect(busy()).toBe(true);
  open({ id: "remote", folder: "/repo/wt", remoteHost: "box", pane: { status: "working" } });
  expect(busy()).toBe(false);
});

it("closes the panes so that they can be reopened until the folder is gone", () => {
  open({ id: "own", folder: "/repo/wt" }, { id: "main", folder: "/repo" });
  const panes = panesInWorktree(PLACE, store().workspaces, store().layouts);
  closePanesInWorktree(PLACE);
  expect(store().layouts.own.root).toBeNull();
  expect(store().layouts.main.root).not.toBeNull();
  expect(useClosedPanes.getState().panes.map((pane) => pane.id)).toEqual(["own-s"]);
  dropClosedPanes(panes);
  expect(useClosedPanes.getState().panes).toEqual([]);
});

it("removes the workspaces of the folder, and keeps the other folders of one with several", async () => {
  open(
    { id: "own", folder: "/repo/wt" },
    { id: "within", folder: "/repo/wt/a", folders: ["/repo/wt/a", "/repo/wt/b"] },
    { id: "first", folder: "/repo/wt", folders: ["/repo/wt", "/api", "/web"] },
    { id: "second", folder: "/api", folders: ["/api", "/repo/wt"] },
    { id: "main", folder: "/repo" },
    { id: "remote", folder: "/repo/wt", remoteHost: "box" },
  );
  await forgetWorktree(PLACE);
  expect(store().workspaces.map(({ id, folder, folders }) => [id, folder, folders])).toEqual([
    ["first", "/api", ["/api", "/web"]],
    ["second", "/api", undefined],
    ["main", "/repo", undefined],
    ["remote", "/repo/wt", undefined],
  ]);
});
