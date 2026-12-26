import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { folderPair } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { useWorkspaces, type Workspace, type WorkspaceLayout } from "@/store/workspaces";
import { useSharedFiles } from "./useSharedFiles";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

const check = vi.fn();
const pair = folderPair("/a", "/b");
const file = { leftPath: "web/a.ts", rightPath: "web/a.ts", overlaps: true };

const layoutOf = (status: string) =>
  ({ root: { id: "l", type: "leaf", session: { sessionId: "s", kind: "agent", status } }, activeSessionId: "s" }) as WorkspaceLayout;

beforeEach(() => {
  check.mockReset();
  useSharedChanges.setState({
    check,
    ignored: {},
    byPair: { [pair.key]: { base: "0", leftBranch: "main", rightBranch: "feat/b", files: [file] } },
  });
  useWorkspaces.setState({
    workspaces: ["a", "b"].map((id) => ({ id, name: id.toUpperCase(), folder: `/${id}`, projectId: "p1" }) as Workspace),
    layouts: { a: layoutOf("idle"), b: layoutOf("working") },
  });
});

it("checks each time the review opens, and not while it is hidden", () => {
  const { rerender } = renderHook(({ visible }) => useSharedFiles("a", "/a", visible), { initialProps: { visible: false } });
  expect(check).not.toHaveBeenCalled();
  rerender({ visible: true });
  rerender({ visible: true });
  expect(check).toHaveBeenCalledExactlyOnceWith([pair]);
  rerender({ visible: false });
  rerender({ visible: true });
  expect(check).toHaveBeenCalledTimes(2);
});

it("names the other workspace and its branch, until the file is ignored or its agent exits", () => {
  const { result } = renderHook(() => useSharedFiles("a", "/a", true));
  expect(result.current).toEqual([expect.objectContaining({ path: "web/a.ts", otherName: "B", otherBranch: "feat/b", otherFolder: "/b" })]);
  act(() => useSharedChanges.getState().ignoreFile(pair.key, file));
  expect(result.current).toEqual([]);
  act(() => useSharedChanges.setState({ ignored: {} }));
  expect(result.current).toHaveLength(1);
  act(() => useWorkspaces.setState({ layouts: { a: layoutOf("idle"), b: layoutOf("exited") } }));
  expect(result.current).toEqual([]);
});

it("shows an ignored file again once it overlaps, and not when it stops", () => {
  const share = (overlaps: boolean) =>
    act(() => useSharedChanges.setState({ byPair: { [pair.key]: { base: "0", leftBranch: null, rightBranch: null, files: [{ ...file, overlaps }] } } }));
  const ignore = (overlaps: boolean) => act(() => useSharedChanges.getState().ignoreFile(pair.key, { ...file, overlaps }));
  const { result } = renderHook(() => useSharedFiles("a", "/a", true));
  share(false);
  ignore(false);
  expect(result.current).toEqual([]);
  share(true);
  expect(result.current).toHaveLength(1);
  ignore(true);
  share(false);
  expect(result.current).toEqual([]);
  share(true);
  expect(result.current).toEqual([]);
});

it("follows the root on screen, not the workspace's own folder", () => {
  const { result } = renderHook(() => useSharedFiles("a", "/second root", true));
  expect(check).toHaveBeenCalledExactlyOnceWith([folderPair("/second root", "/b")]);
  expect(result.current).toEqual([]);
});
