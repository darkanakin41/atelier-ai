import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { SessionStatus } from "@/lib/sessionStatus";

const { mockRefresh } = vi.hoisted(() => ({ mockRefresh: vi.fn() }));
vi.mock("@/store/sessionStats", () => ({
  useSessionStats: (sel: (s: { refresh: typeof mockRefresh }) => unknown) => sel({ refresh: mockRefresh }),
}));

import { useSessionStatsRefresh, SETTLE_REFRESH_MS, WORKING_REFRESH_MS } from "./useSessionStatsRefresh";

describe("useSessionStatsRefresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockRefresh.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("does nothing without a session id", () => {
    renderHook(() => useSessionStatsRefresh(undefined, undefined, "working"));
    vi.advanceTimersByTime(WORKING_REFRESH_MS * 2);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("refreshes immediately and on an interval while working", () => {
    renderHook(() => useSessionStatsRefresh("cs-1", "box", "working"));
    expect(mockRefresh).toHaveBeenCalledWith("cs-1", "box", undefined);
    vi.advanceTimersByTime(WORKING_REFRESH_MS * 2);
    expect(mockRefresh).toHaveBeenCalledTimes(3);
  });

  it("refreshes once after a settle delay when the turn ends, then stops polling", () => {
    const { rerender } = renderHook(
      ({ status }: { status: SessionStatus }) => useSessionStatsRefresh("cs-1", undefined, status),
      { initialProps: { status: "working" } },
    );
    mockRefresh.mockClear();
    rerender({ status: "done" });
    expect(mockRefresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SETTLE_REFRESH_MS);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(WORKING_REFRESH_MS * 3);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending settle refresh on unmount", () => {
    const { unmount } = renderHook(() => useSessionStatsRefresh("cs-1", undefined, "blocked"));
    unmount();
    vi.advanceTimersByTime(SETTLE_REFRESH_MS);
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
