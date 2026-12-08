import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("@/store/sessionStats", () => ({
  useSessionStats: (sel: (s: { refresh: typeof refresh }) => unknown) => sel({ refresh }),
}));

import { useLiveStatsRefresh } from "./useLiveStatsRefresh";
import { WORKING_REFRESH_MS } from "./useSessionStatsRefresh";

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

const IDLE = { statsId: "idle", host: "forge", configDir: "/cfg", working: false };
const WORKING = { statsId: "busy", working: true };

describe("useLiveStatsRefresh", () => {
  it("reads every session once, then only the working ones on an interval", () => {
    renderHook(() => useLiveStatsRefresh([IDLE, WORKING]));
    expect(refresh.mock.calls).toEqual([
      ["idle", "forge", "/cfg"],
      ["busy", undefined, undefined],
    ]);

    refresh.mockClear();
    act(() => {
      vi.advanceTimersByTime(WORKING_REFRESH_MS);
    });
    expect(refresh.mock.calls).toEqual([["busy", undefined, undefined]]);
  });

  it("sets no interval when nothing is working", () => {
    renderHook(() => useLiveStatsRefresh([IDLE]));
    refresh.mockClear();
    act(() => {
      vi.advanceTimersByTime(WORKING_REFRESH_MS * 2);
    });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does not re-read for a new array with the same targets", () => {
    const { rerender } = renderHook(({ targets }) => useLiveStatsRefresh(targets), { initialProps: { targets: [IDLE] } });
    rerender({ targets: [{ ...IDLE }] });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
