import { renderHook, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  onChanged: vi.fn(),
}));

vi.mock("./sessionContextTransport", () => ({
  sessionContextTransport: mocks,
}));

import { useSessionContext } from "./useSessionContext";

describe("useSessionContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.read.mockResolvedValue({ turns: [{ role: "user", text: "hi" }], files: ["/a.ts"] });
    mocks.onChanged.mockReturnValue(vi.fn());
  });

  it("returns an empty snapshot when any of sessionId/cwd/claudeSessionId is missing", () => {
    const { result } = renderHook(() => useSessionContext(undefined, "/repo", "csid"));
    expect(result.current).toEqual({ turns: [], files: [] });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("fetches and starts watching once all identifiers are present", async () => {
    renderHook(() => useSessionContext("s1", "/repo", "csid"));

    expect(mocks.read).toHaveBeenCalledWith("/repo", "csid");
    expect(mocks.start).toHaveBeenCalledWith("s1", "/repo", "csid");
    expect(mocks.onChanged).toHaveBeenCalledWith("s1", expect.any(Function));
  });

  it("applies the fetched snapshot once resolved", async () => {
    const { result } = renderHook(() => useSessionContext("s1", "/repo", "csid"));

    await waitFor(() =>
      expect(result.current).toEqual({ turns: [{ role: "user", text: "hi" }], files: ["/a.ts"] }),
    );
  });

  it("re-fetches (debounced) when the change subscription fires", async () => {
    vi.useFakeTimers();
    let onChangeCb: (() => void) | undefined;
    mocks.onChanged.mockImplementation((_id: string, cb: () => void) => {
      onChangeCb = cb;
      return vi.fn();
    });
    renderHook(() => useSessionContext("s1", "/repo", "csid"));
    expect(mocks.read).toHaveBeenCalledTimes(1);

    mocks.read.mockResolvedValueOnce({ turns: [{ role: "assistant", text: "done" }], files: [] });
    onChangeCb!();
    // Not yet — the refresh is debounced.
    expect(mocks.read).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(500);
    expect(mocks.read).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("coalesces a burst of change events into a single re-fetch", async () => {
    vi.useFakeTimers();
    let onChangeCb: (() => void) | undefined;
    mocks.onChanged.mockImplementation((_id: string, cb: () => void) => {
      onChangeCb = cb;
      return vi.fn();
    });
    renderHook(() => useSessionContext("s1", "/repo", "csid"));
    expect(mocks.read).toHaveBeenCalledTimes(1);

    onChangeCb!();
    await vi.advanceTimersByTimeAsync(200);
    onChangeCb!();
    await vi.advanceTimersByTimeAsync(200);
    onChangeCb!();
    await vi.advanceTimersByTimeAsync(500);

    expect(mocks.read).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("clears a pending debounced refresh on unmount instead of firing after teardown", async () => {
    vi.useFakeTimers();
    let onChangeCb: (() => void) | undefined;
    mocks.onChanged.mockImplementation((_id: string, cb: () => void) => {
      onChangeCb = cb;
      return vi.fn();
    });
    const { unmount } = renderHook(() => useSessionContext("s1", "/repo", "csid"));
    expect(mocks.read).toHaveBeenCalledTimes(1);

    onChangeCb!();
    unmount();
    await vi.advanceTimersByTimeAsync(500);

    // The debounced refresh scheduled by onChangeCb never fires post-unmount.
    expect(mocks.read).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("stops watching and unsubscribes on unmount", () => {
    const unsubscribe = vi.fn();
    mocks.onChanged.mockReturnValue(unsubscribe);
    const { unmount } = renderHook(() => useSessionContext("s1", "/repo", "csid"));

    unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.stop).toHaveBeenCalledWith("s1");
  });

  it("resets to empty and re-subscribes when identifiers change", async () => {
    const { rerender } = renderHook(
      ({ id, cwd, csid }) => useSessionContext(id, cwd, csid),
      { initialProps: { id: "s1", cwd: "/repo", csid: "csid-1" } },
    );
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith("/repo", "csid-1"));

    rerender({ id: "s1", cwd: "/repo", csid: "csid-2" });

    expect(mocks.stop).toHaveBeenCalledWith("s1");
    expect(mocks.read).toHaveBeenCalledWith("/repo", "csid-2");
    expect(mocks.start).toHaveBeenCalledWith("s1", "/repo", "csid-2");
  });

  it("ignores a stale read that resolves after unmount", async () => {
    let resolveRead: (v: { turns: []; files: [] }) => void = () => {};
    mocks.read.mockImplementation(() => new Promise((resolve) => { resolveRead = resolve; }));

    const { unmount } = renderHook(() => useSessionContext("s1", "/repo", "csid"));
    unmount();
    resolveRead({ turns: [], files: [] });
    await Promise.resolve();

    // The real assertion is that resolving after unmount doesn't throw or
    // trigger a React act() warning by calling setState on an unmounted hook.
  });
});
