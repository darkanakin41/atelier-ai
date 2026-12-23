import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { makeLeaf } from "@/lib/paneTree";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

import { useLiveLayouts } from "@/lib/useLiveLayouts";
import { useWorkspaces } from "@/store/workspaces";

it("returns new layouts only when a field that its readers use changes", () => {
  useWorkspaces.setState({
    layouts: { ws: { root: makeLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" } },
  });
  const { result } = renderHook(() => useLiveLayouts());
  const before = result.current;

  act(() => useWorkspaces.getState().updateLiveCwd("ws", "s1", "/elsewhere"));
  expect(useWorkspaces.getState().layouts).not.toBe(before);
  expect(result.current).toBe(before);

  act(() => useWorkspaces.getState().applySessionEvent("ws", "s1", "blocked"));
  expect(result.current).toBe(useWorkspaces.getState().layouts);
});
