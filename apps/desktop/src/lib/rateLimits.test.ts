import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  tightestWindow,
  tightestWindowLabeled,
  tightestQuotaAcross,
  hasRenderableQuota,
  formatResetsAt,
  resolveRateLimit,
  type RateLimitStatus,
  type RateLimitWindow,
} from "./rateLimits";

const window = (percent: number | null, resetsAt: string | null = null): RateLimitWindow => ({
  percent,
  resetsAt,
});

describe("tightestWindow", () => {
  it("returns null when unavailable", () => {
    const status: RateLimitStatus = { status: "unavailable", reason: "no token" };
    expect(tightestWindow(status)).toBeNull();
  });

  it("returns null when both windows are absent", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: null, sevenDay: null };
    expect(tightestWindow(status)).toBeNull();
  });

  it("returns null when windows are present but percent is null", () => {
    const status: RateLimitStatus = {
      status: "available",
      fiveHour: window(null),
      sevenDay: window(null),
    };
    expect(tightestWindow(status)).toBeNull();
  });

  it("picks the higher-percent window", () => {
    const fiveHour = window(20, "2026-07-23T18:00:00Z");
    const sevenDay = window(85, "2026-07-28T00:00:00Z");
    const status: RateLimitStatus = { status: "available", fiveHour, sevenDay };
    expect(tightestWindow(status)).toBe(sevenDay);
  });

  it("ignores a null-percent window and returns the other one", () => {
    const sevenDay = window(60);
    const status: RateLimitStatus = { status: "available", fiveHour: window(null), sevenDay };
    expect(tightestWindow(status)).toBe(sevenDay);
  });

  it("returns the single available window when only one is present", () => {
    const fiveHour = window(15);
    const status: RateLimitStatus = { status: "available", fiveHour, sevenDay: null };
    expect(tightestWindow(status)).toBe(fiveHour);
  });
});

describe("tightestWindowLabeled", () => {
  it("returns null when unavailable", () => {
    expect(tightestWindowLabeled({ status: "unavailable", reason: "no token" })).toBeNull();
  });

  it("returns null when no window has a usable percent", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: window(null), sevenDay: null };
    expect(tightestWindowLabeled(status)).toBeNull();
  });

  it("labels the tighter window as 5h", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: window(87, "r"), sevenDay: window(20) };
    expect(tightestWindowLabeled(status)).toEqual({ percent: 87, resetsAt: "r", window: "5h" });
  });

  it("labels the tighter window as 7d", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: window(20), sevenDay: window(85, "r") };
    expect(tightestWindowLabeled(status)).toEqual({ percent: 85, resetsAt: "r", window: "7d" });
  });
});

describe("tightestQuotaAcross", () => {
  it("returns null when no status has a renderable quota", () => {
    expect(tightestQuotaAcross([{ status: "unavailable", reason: "x" }])).toBeNull();
  });

  it("returns the single machine's tightest window, labeled", () => {
    const status: RateLimitStatus = { status: "available", fiveHour: window(42, "r"), sevenDay: null };
    expect(tightestQuotaAcross([status])).toEqual({ percent: 42, windowLabel: "5h window", resetsAt: "r" });
  });

  it("picks the most urgent window across multiple machines", () => {
    const local: RateLimitStatus = { status: "available", fiveHour: window(20), sevenDay: null };
    const remote: RateLimitStatus = { status: "available", fiveHour: null, sevenDay: window(90, "r") };
    expect(tightestQuotaAcross([local, remote])).toEqual({ percent: 90, windowLabel: "7d window", resetsAt: "r" });
  });

  it("skips machines with no renderable quota", () => {
    const unavailable: RateLimitStatus = { status: "unavailable", reason: "x" };
    const local: RateLimitStatus = { status: "available", fiveHour: window(30), sevenDay: null };
    expect(tightestQuotaAcross([unavailable, local])).toEqual({ percent: 30, windowLabel: "5h window", resetsAt: null });
  });
});

describe("hasRenderableQuota", () => {
  it("is false for null", () => {
    expect(hasRenderableQuota(null)).toBe(false);
  });

  it("is false when unavailable", () => {
    expect(hasRenderableQuota({ status: "unavailable", reason: "no token" })).toBe(false);
  });

  it("is false when available but no window has a usable percent", () => {
    expect(hasRenderableQuota({ status: "available", fiveHour: window(null), sevenDay: null })).toBe(false);
  });

  it("is true when at least one window has a percent", () => {
    expect(hasRenderableQuota({ status: "available", fiveHour: window(20), sevenDay: null })).toBe(true);
  });
});

describe("formatResetsAt", () => {
  it("returns null for null input", () => {
    expect(formatResetsAt(null)).toBeNull();
  });

  it("formats an ISO date string to a non-invalid value", () => {
    const out = formatResetsAt("2026-07-23T18:00:00Z");
    expect(out).not.toBeNull();
    expect(out).not.toMatch(/Invalid Date/);
    expect(out).toBe(new Date("2026-07-23T18:00:00Z").toLocaleString());
  });

  it("parses a numeric-epoch-seconds string as an epoch, not Invalid Date", () => {
    const out = formatResetsAt("1785000000");
    expect(out).not.toMatch(/Invalid Date/);
    expect(out).toBe(new Date(1785000000 * 1000).toLocaleString());
  });
});

describe("resolveRateLimit", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resolves to the fetch's own result when it settles before the deadline", async () => {
    const available: RateLimitStatus = { status: "available", fiveHour: window(10), sevenDay: null };
    const result = resolveRateLimit(Promise.resolve(available), 1000);
    await vi.advanceTimersByTimeAsync(0);
    await expect(result).resolves.toBe(available);
  });

  it("maps a timed-out fetch to an unavailable status instead of rejecting", async () => {
    const never = new Promise<RateLimitStatus>(() => {});
    const result = resolveRateLimit(never, 1000);
    const assertion = expect(result).resolves.toEqual({ status: "unavailable", reason: "timed out" });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it("maps a rejected fetch to an unavailable status instead of propagating the rejection", async () => {
    const result = resolveRateLimit(Promise.reject(new Error("network down")), 1000);
    await expect(result).resolves.toEqual({ status: "unavailable", reason: "timed out" });
  });
});
