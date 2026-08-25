import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePreviewThumbnail } from "./usePreviewThumbnail";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

beforeEach(() => {
  vi.useFakeTimers();
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue("data:image/png;base64,abc123");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("usePreviewThumbnail", () => {
  it("does not capture while inactive", async () => {
    renderHook(() => usePreviewThumbnail("pane-1", false, "connected"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("does not capture while disconnected, even if active", async () => {
    renderHook(() => usePreviewThumbnail("pane-1", true, "idle"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("captures immediately once active and connected", async () => {
    renderHook(() => usePreviewThumbnail("pane-1", true, "connected"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockInvoke).toHaveBeenCalledWith("preview_thumbnail", { paneId: "pane-1" });
  });

  it("stores the returned data url", async () => {
    const { result } = renderHook(() => usePreviewThumbnail("pane-1", true, "connected"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe("data:image/png;base64,abc123");
  });

  it("keeps the previous thumbnail when a poll resolves null", async () => {
    const { result } = renderHook(() => usePreviewThumbnail("pane-1", true, "connected"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe("data:image/png;base64,abc123");

    mockInvoke.mockResolvedValueOnce(null);
    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });
    expect(result.current).toBe("data:image/png;base64,abc123");
  });

  it("polls again after the interval elapses", async () => {
    renderHook(() => usePreviewThumbnail("pane-1", true, "connected"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockInvoke).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(3000);
      await Promise.resolve();
    });
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });

  it("stops polling once the pane becomes inactive", async () => {
    const { rerender } = renderHook(
      ({ isActive }) => usePreviewThumbnail("pane-1", isActive, "connected"),
      { initialProps: { isActive: true } },
    );
    await act(async () => {
      await Promise.resolve();
    });
    const callsWhileActive = mockInvoke.mock.calls.length;

    rerender({ isActive: false });
    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });
    expect(mockInvoke).toHaveBeenCalledTimes(callsWhileActive);
  });

  it("clears the thumbnail when the pane disconnects", async () => {
    const { result, rerender } = renderHook(
      ({ status }: { status: "connected" | "idle" }) => usePreviewThumbnail("pane-1", true, status),
      { initialProps: { status: "connected" } },
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe("data:image/png;base64,abc123");

    rerender({ status: "idle" });
    expect(result.current).toBeNull();
  });

  it("ignores a resolved capture after unmount", async () => {
    let resolveCapture: (value: string) => void = () => {};
    mockInvoke.mockReturnValueOnce(new Promise((resolve) => { resolveCapture = resolve; }));
    const { unmount } = renderHook(() => usePreviewThumbnail("pane-1", true, "connected"));

    unmount();
    await act(async () => {
      resolveCapture("data:image/png;base64,late");
      await Promise.resolve();
    });
    // No assertion target survives unmount; the point is that resolving after unmount
    // must not throw (no state update on an unmounted component).
  });

  it("swallows a rejected capture instead of throwing, and leaves the thumbnail null", async () => {
    mockInvoke.mockReset();
    mockInvoke.mockRejectedValueOnce(new Error("no target"));
    let result: { current: string | null } | undefined;
    expect(() => {
      result = renderHook(() => usePreviewThumbnail("pane-1", true, "connected")).result;
    }).not.toThrow();
    await act(async () => {
      await Promise.resolve();
    });
    expect(result!.current).toBeNull();
  });
});
