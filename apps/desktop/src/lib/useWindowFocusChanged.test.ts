import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

let focusHandler: ((e: { payload: boolean }) => void) | undefined;
let resolveRegistration: ((fn: () => void) => void) | undefined;
const mockOnFocusChanged = vi.fn();
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ onFocusChanged: mockOnFocusChanged }),
}));

import { useWindowFocusChanged } from "./useWindowFocusChanged";

beforeEach(() => {
  focusHandler = undefined;
  resolveRegistration = undefined;
  mockOnFocusChanged.mockReset().mockImplementation(
    (cb: (e: { payload: boolean }) => void) =>
      new Promise<() => void>((resolve) => {
        focusHandler = cb;
        resolveRegistration = resolve;
      }),
  );
});

describe("useWindowFocusChanged", () => {
  it("calls the handler with the latest payload when focus changes", async () => {
    const onFocusChange = vi.fn();
    renderHook(() => useWindowFocusChanged(onFocusChange));
    resolveRegistration!(vi.fn());
    await Promise.resolve();

    focusHandler!({ payload: true });
    expect(onFocusChange).toHaveBeenCalledWith(true);

    focusHandler!({ payload: false });
    expect(onFocusChange).toHaveBeenCalledWith(false);
  });

  it("always calls the latest handler, not the one from the render that subscribed", async () => {
    const first = vi.fn();
    const { rerender } = renderHook(({ handler }) => useWindowFocusChanged(handler), {
      initialProps: { handler: first },
    });
    resolveRegistration!(vi.fn());
    await Promise.resolve();

    const second = vi.fn();
    rerender({ handler: second });

    focusHandler!({ payload: true });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(true);
  });

  it("unsubscribes on unmount once registration has resolved", async () => {
    const unlisten = vi.fn();
    const { unmount } = renderHook(() => useWindowFocusChanged(vi.fn()));
    resolveRegistration!(unlisten);
    await Promise.resolve();

    unmount();
    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("invokes the unlisten fn immediately when unmounted before registration resolves", async () => {
    const unlisten = vi.fn();
    const { unmount } = renderHook(() => useWindowFocusChanged(vi.fn()));
    unmount();

    resolveRegistration!(unlisten);
    await Promise.resolve();

    expect(unlisten).toHaveBeenCalledOnce();
  });

  it("does not surface an unhandled rejection when registration rejects", async () => {
    mockOnFocusChanged.mockReset().mockImplementation(() => Promise.reject(new Error("no window")));
    const onUnhandledRejection = vi.fn();
    process.once("unhandledRejection", onUnhandledRejection);

    renderHook(() => useWindowFocusChanged(vi.fn()));
    await Promise.resolve();
    await Promise.resolve();

    process.off("unhandledRejection", onUnhandledRejection);
    expect(onUnhandledRejection).not.toHaveBeenCalled();
  });
});
