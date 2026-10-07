import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useNow } from "./useNow";

describe("useNow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  it("ticks at the given interval", () => {
    const { result } = renderHook(() => useNow(1_000));
    expect(result.current).toBe(1_000_000);
    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current).toBe(1_001_000);
  });

  it("re-reads the clock when the interval changes", () => {
    const { result, rerender } = renderHook(({ ms }) => useNow(ms), { initialProps: { ms: 30_000 } });
    vi.setSystemTime(1_005_000);
    rerender({ ms: 1_000 });
    expect(result.current).toBe(1_005_000);
  });
});
