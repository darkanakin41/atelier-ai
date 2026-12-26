import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { folderPair } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { useWorkspaces, type Workspace, type WorkspaceLayout } from "@/store/workspaces";
import { useSharedChangeChecks } from "./useSharedChangeChecks";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

const check = vi.fn();

function setStatus(statuses: Record<string, string>, kind = "agent") {
  const layouts = Object.fromEntries(
    Object.entries(statuses).map(([id, status]) => [
      id,
      { root: { id, type: "leaf", session: { sessionId: id, kind, status } }, activeSessionId: id } as WorkspaceLayout,
    ]),
  );
  act(() => useWorkspaces.setState({ layouts }));
}

beforeEach(() => {
  check.mockReset();
  useSharedChanges.setState({ check });
  useWorkspaces.setState({
    workspaces: ["a", "b", "c"].map((id) => ({ id, name: id, folder: `/${id}`, projectId: "p1" }) as Workspace),
    layouts: {},
  });
  setStatus({ a: "working", b: "working", c: "idle" });
  renderHook(() => useSharedChangeChecks());
});

it.each(["done", "idle"])("checks the pairs of an agent whose turn ends as %s", (status) => {
  setStatus({ a: status, b: "working", c: "idle" });
  expect(check).toHaveBeenCalledExactlyOnceWith([folderPair("/a", "/b"), folderPair("/a", "/c")]);
});

it("checks nothing while a turn goes on, starts, or ends with the agent", () => {
  setStatus({ a: "blocked", b: "working", c: "working" });
  setStatus({ a: "working", b: "exited", c: "working" });
  expect(check).not.toHaveBeenCalled();
});

it("does not follow terminals", () => {
  setStatus({ a: "working", b: "idle" }, "terminal");
  setStatus({ a: "idle", b: "idle" }, "terminal");
  expect(check).not.toHaveBeenCalled();
});
