import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSessionStatsSummary } from "./useSessionStatsSummary";
import type { SessionStats } from "@/lib/sessionStats";

const stats: SessionStats = {
  startedAt: "2026-10-01T10:00:00Z",
  lastPromptAt: "2026-10-01T10:00:00Z",
  lastTurnDurationMs: null,
  lastTurnEndedAt: null,
  latestModel: null,
  latestContextTokens: null,
  days: [],
};

describe("useSessionStatsSummary", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse("2026-10-01T10:00:10Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("returns null without stats", () => {
    const { result } = renderHook(() => useSessionStatsSummary(null, false));
    expect(result.current).toBeNull();
  });

  it("ticks the running turn every second while working", () => {
    const { result } = renderHook(() => useSessionStatsSummary(stats, true));
    expect(result.current?.currentTurnMs).toBe(10_000);
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current?.currentTurnMs).toBe(11_000);
  });

  it("ticks only every 30s at rest", () => {
    const { result } = renderHook(() => useSessionStatsSummary(stats, false));
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current?.elapsedMs).toBe(10_000);
    act(() => vi.advanceTimersByTime(29_000));
    expect(result.current?.elapsedMs).toBe(40_000);
  });
});
