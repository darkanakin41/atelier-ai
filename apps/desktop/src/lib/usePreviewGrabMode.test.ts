import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePreviewGrabMode } from "./usePreviewGrabMode";

const { mockInvoke, mockListen } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockListen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

beforeEach(() => {
  vi.clearAllMocks();
  mockInvoke.mockResolvedValue(undefined);
  mockListen.mockResolvedValue(vi.fn());
});

describe("usePreviewGrabMode", () => {
  it("starts disarmed with no selection", () => {
    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    expect(result.current.armed).toBe(false);
    expect(result.current.lastSelection).toBeNull();
  });

  it("subscribes to preview-grab-selected on mount", () => {
    renderHook(() => usePreviewGrabMode("ws-1"));
    expect(mockListen).toHaveBeenCalledWith("preview-grab-selected", expect.any(Function));
  });

  it("unsubscribes from preview-grab-selected on unmount", async () => {
    const unsubscribe = vi.fn();
    mockListen.mockResolvedValue(unsubscribe);
    const { unmount } = renderHook(() => usePreviewGrabMode("ws-1"));
    // Let subscribeById's listen() promise resolve so the unsubscribe fn is stored.
    await act(async () => {
      await Promise.resolve();
    });
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("toggling arms and invokes preview_grab_set_armed with the new state", () => {
    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));

    act(() => result.current.toggle());
    expect(result.current.armed).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { id: "ws-1", armed: true });

    act(() => result.current.toggle());
    expect(result.current.armed).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { id: "ws-1", armed: false });
  });

  it("updates lastSelection when a matching preview-grab-selected event fires", async () => {
    let handler!: (e: { payload: unknown }) => void;
    mockListen.mockImplementation((_event: string, cb: (e: { payload: unknown }) => void) => {
      handler = cb;
      return Promise.resolve(vi.fn());
    });

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: { id: "ws-1", type: "select", selector: "div:nth-of-type(1)", x: 1, y: 2, width: 3, height: 4 },
      });
    });

    expect(result.current.lastSelection).toEqual({
      type: "select",
      selector: "div:nth-of-type(1)",
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });

  it("ignores events for a different workspace id", async () => {
    let handler!: (e: { payload: unknown }) => void;
    mockListen.mockImplementation((_event: string, cb: (e: { payload: unknown }) => void) => {
      handler = cb;
      return Promise.resolve(vi.fn());
    });

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: { id: "ws-2", type: "select", selector: "div", x: 0, y: 0, width: 0, height: 0 },
      });
    });

    expect(result.current.lastSelection).toBeNull();
  });
});
