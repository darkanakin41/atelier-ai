import { describe, it, expect } from "vitest";
import {
  filterDays,
  sumTotals,
  byModel,
  distinctSessions,
  costForDays,
  groupUsageByEmail,
  emptyTotals,
  type DayModel,
} from "./usage";

const day = (date: string, model: string, input: number, sids: string[]): DayModel => ({
  date,
  model,
  totals: { inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: sids.length },
  sessionIds: sids,
});

const NOW = Date.parse("2026-05-30T12:00:00Z");

describe("filterDays", () => {
  const days = [day("2026-05-30", "m", 1, ["a"]), day("2026-05-20", "m", 1, ["b"]), day("2026-04-01", "m", 1, ["c"])];
  it("all returns everything", () => {
    expect(filterDays(days, "all", NOW)).toHaveLength(3);
  });
  it("today keeps only today (local date)", () => {
    expect(filterDays(days, "today", NOW).map((d) => d.date)).toEqual(["2026-05-30"]);
  });
  it("30d drops older", () => {
    expect(filterDays(days, "30d", NOW).map((d) => d.date).sort()).toEqual(["2026-05-20", "2026-05-30"]);
  });

  it("buckets 'today' by local date, not UTC date, near local midnight", () => {
    // Fixed UTC+2 offset (no DST ambiguity). At 23:30 UTC the local clock has
    // already rolled over to the next day, so "today" locally is one day
    // ahead of the UTC calendar date.
    const originalTz = process.env.TZ;
    process.env.TZ = "Etc/GMT-2";
    try {
      const localMidnightCrossing = Date.parse("2026-05-30T23:30:00Z");
      const localToday = day("2026-05-31", "m", 1, ["a"]);
      const utcToday = day("2026-05-30", "m", 1, ["b"]);

      const result = filterDays([localToday, utcToday], "today", localMidnightCrossing);

      expect(result.map((d) => d.date)).toEqual(["2026-05-31"]);
    } finally {
      process.env.TZ = originalTz;
    }
  });
});

describe("aggregation", () => {
  const days = [day("2026-05-30", "claude-opus-4-8", 10, ["a", "b"]), day("2026-05-29", "claude-opus-4-8", 5, ["a"])];
  it("sumTotals adds token types and messages", () => {
    expect(sumTotals(days).inputTokens).toBe(15);
    expect(sumTotals(days).messages).toBe(3);
  });
  it("distinctSessions unions ids", () => {
    expect(distinctSessions(days)).toBe(2);
  });
  it("byModel groups per model", () => {
    const m = byModel(days);
    expect(m).toHaveLength(1);
    expect(m[0].model).toBe("claude-opus-4-8");
    expect(m[0].totals.inputTokens).toBe(15);
  });
  it("costForDays sums known models and flags unknown", () => {
    const mixed = [day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["a"]), day("2026-05-30", "mystery", 1_000_000, ["b"])];
    const c = costForDays(mixed);
    expect(c.total).toBeCloseTo(3, 6);
    expect(c.hasUnpriced).toBe(true);
  });
});

describe("groupUsageByEmail", () => {
  it("sums machines with the same email and buckets logged-out as Unattributed", () => {
    const m1 = [day("2026-05-30", "m", 10, ["a"])];
    const m2 = [day("2026-05-30", "m", 20, ["b"])];
    const m3 = [day("2026-05-30", "m", 5, ["c"])];
    const groups = groupUsageByEmail([
      { email: "x@y.z", days: m1 },
      { email: "x@y.z", days: m2 },
      { email: null, days: m3 },
    ]);
    const x = groups.find((g) => g.email === "x@y.z")!;
    expect(sumTotals(x.days).inputTokens).toBe(30);
    expect(groups.find((g) => g.email === "Unattributed")).toBeTruthy();
  });
});

describe("emptyTotals", () => {
  it("is all zero", () => {
    expect(emptyTotals()).toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 0 });
  });
});
