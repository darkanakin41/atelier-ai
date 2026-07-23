import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useUsageWarning, quotaIndicator } from "./useUsageWarning";
import type { RateLimitStatus } from "./rateLimits";

const day = (date: string, input: number) => ({
  date,
  model: "claude-sonnet-4-6",
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
  sessionIds: ["s"],
});

const UNAVAILABLE: RateLimitStatus = { status: "unavailable", reason: "no token" };

function mockInvoke(overrides: { localUsage?: unknown; rateLimits?: RateLimitStatus } = {}) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === "read_local_usage") return Promise.resolve(overrides.localUsage ?? { days: [], files: [] });
    if (cmd === "read_local_rate_limits") return Promise.resolve(overrides.rateLimits ?? UNAVAILABLE);
    return Promise.resolve(null);
  });
}

const TODAY = new Date().toISOString().slice(0, 10);
const RECENTLY = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);

beforeEach(() => {
  invoke.mockReset();
});

describe("useUsageWarning — heuristic fallback (no usable quota data)", () => {
  it("starts with no warning before the fetch resolves", () => {
    invoke.mockImplementation(() => new Promise(() => {}));
    const { result } = renderHook(() => useUsageWarning());
    expect(result.current.level).toBe("none");
    expect(result.current.source).toBe("heuristic");
  });

  it("surfaces a warning once local usage crosses the threshold", async () => {
    mockInvoke({ localUsage: { days: [day(RECENTLY, 100), day(TODAY, 90)] } });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.level).toBe("warning"));
    expect(result.current.source).toBe("heuristic");
  });

  it("stays at no warning when usage is well under the threshold", async () => {
    mockInvoke({ localUsage: { days: [day(RECENTLY, 100), day(TODAY, 10)] } });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(result.current.level).toBe("none");
  });

  it("does not throw and stays at no warning when both reads fail", async () => {
    invoke.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(result.current.level).toBe("none");
    expect(result.current.source).toBe("heuristic");
  });

  it("falls back to the heuristic when the quota endpoint is unavailable", async () => {
    mockInvoke({
      localUsage: { days: [day(RECENTLY, 100), day(TODAY, 90)] },
      rateLimits: { status: "unavailable", reason: "no OAuth token" },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.level).toBe("warning"));
    expect(result.current.source).toBe("heuristic");
  });
});

describe("useUsageWarning — real quota data", () => {
  it("prefers real quota over the heuristic once it resolves", async () => {
    mockInvoke({
      localUsage: { days: [day(RECENTLY, 100), day(TODAY, 10)] }, // heuristic alone would say "none"
      rateLimits: {
        status: "available",
        fiveHour: { percent: 92, resetsAt: "2026-07-23T18:00:00Z" },
        sevenDay: null,
      },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.level).toBe("warning");
    if (result.current.source === "quota") {
      expect(result.current.percent).toBe(92);
      expect(result.current.resetsAt).toBe("2026-07-23T18:00:00Z");
    }
  });

  it("reports no warning when quota is available but under the threshold", async () => {
    mockInvoke({
      rateLimits: {
        status: "available",
        fiveHour: { percent: 15, resetsAt: null },
        sevenDay: { percent: 5, resetsAt: null },
      },
    });
    const { result } = renderHook(() => useUsageWarning());
    await waitFor(() => expect(result.current.source).toBe("quota"));
    expect(result.current.level).toBe("none");
  });
});

describe("quotaIndicator", () => {
  it("returns null when unavailable", () => {
    expect(quotaIndicator(UNAVAILABLE)).toBeNull();
  });

  it("returns null when available but no window has a percent", () => {
    const status: RateLimitStatus = {
      status: "available",
      fiveHour: { percent: null, resetsAt: null },
      sevenDay: null,
    };
    expect(quotaIndicator(status)).toBeNull();
  });

  it("uses a custom threshold", () => {
    const status: RateLimitStatus = {
      status: "available",
      fiveHour: { percent: 50, resetsAt: null },
      sevenDay: null,
    };
    expect(quotaIndicator(status, 40)?.level).toBe("warning");
    expect(quotaIndicator(status, 60)?.level).toBe("none");
  });
});
