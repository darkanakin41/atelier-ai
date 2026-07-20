import { describe, it, expect } from "vitest";
import {
  filterDays,
  filterFileUsage,
  sumTotals,
  byModel,
  distinctSessions,
  costForDays,
  groupUsageByEmail,
  groupUsageByAccount,
  emptyTotals,
  computeUsageWarning,
  USAGE_WARNING_THRESHOLD_PCT,
  type DayModel,
  type FileUsage,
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

describe("filterFileUsage", () => {
  const NOW2 = Date.parse("2026-05-30T12:00:00Z");
  const files: FileUsage[] = [
    { sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])] },
    { sessionId: "s2", days: [day("2026-04-01", "m", 1, ["s2"])] },
  ];

  it("keeps files with at least one day inside the window", () => {
    const filtered = filterFileUsage(files, "today", NOW2);
    expect(filtered).toEqual([files[0]]);
  });

  it("drops a file whose days all fall outside the window", () => {
    const filtered = filterFileUsage(files, "today", NOW2);
    expect(filtered.find((f) => f.sessionId === "s2")).toBeUndefined();
  });

  it("'all' keeps every file unchanged", () => {
    expect(filterFileUsage(files, "all", NOW2)).toEqual(files);
  });
});

describe("groupUsageByAccount", () => {
  const fileFor = (sessionId: string, input: number): FileUsage => ({
    sessionId,
    days: [day("2026-05-30", "m", input, [sessionId])],
  });
  const accounts = [
    { id: "acc-1", label: "Work" },
    { id: "acc-2", label: "Personal" },
  ];

  it("buckets sessions by their mapped account label", () => {
    const files = [fileFor("s1", 10), fileFor("s2", 20)];
    const map = { s1: "acc-1", s2: "acc-2" };
    const groups = groupUsageByAccount(files, map, accounts);
    expect(groups.find((g) => g.accountLabel === "Work")).toBeTruthy();
    expect(groups.find((g) => g.accountLabel === "Personal")).toBeTruthy();
    expect(sumTotals(groups.find((g) => g.accountLabel === "Work")!.days).inputTokens).toBe(10);
  });

  it("falls back to the raw accountId when no matching account label exists", () => {
    const groups = groupUsageByAccount([fileFor("s1", 5)], { s1: "acc-unknown" }, accounts);
    expect(groups[0].accountLabel).toBe("acc-unknown");
  });

  it("buckets unmapped sessions and null sessionIds as Unattributed", () => {
    const files = [fileFor("s1", 5), { sessionId: null, days: [day("2026-05-30", "m", 1, [])] }];
    const groups = groupUsageByAccount(files, {}, accounts);
    expect(groups).toHaveLength(1);
    expect(groups[0].accountId).toBe("unattributed");
    expect(groups[0].accountLabel).toBe("Unattributed");
  });

  it("keeps two accounts with the same label but different ids in separate groups", () => {
    const sameLabel = [
      { id: "acc-1", label: "Claude" },
      { id: "acc-2", label: "Claude" },
    ];
    const files = [fileFor("s1", 10), fileFor("s2", 20)];
    const map = { s1: "acc-1", s2: "acc-2" };
    const groups = groupUsageByAccount(files, map, sameLabel);
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.accountId).sort()).toEqual(["acc-1", "acc-2"]);
    expect(sumTotals(groups.find((g) => g.accountId === "acc-1")!.days).inputTokens).toBe(10);
    expect(sumTotals(groups.find((g) => g.accountId === "acc-2")!.days).inputTokens).toBe(20);
  });
});

describe("emptyTotals", () => {
  it("is all zero", () => {
    expect(emptyTotals()).toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 0 });
  });
});

describe("computeUsageWarning", () => {
  const NOW3 = Date.parse("2026-05-30T12:00:00Z");

  it("warns when today's tokens reach the threshold percent of the trailing-30d peak day", () => {
    const days = [
      day("2026-05-01", "m", 100, ["a"]), // peak day within the 30d window
      day("2026-05-30", "m", 90, ["b"]), // today: 90% of peak, above the 80% default threshold
    ];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("warning");
    expect(w.todayTokens).toBe(90);
    expect(w.peakTokens).toBe(100);
    expect(w.percentOfPeak).toBeCloseTo(90, 6);
  });

  it("does not warn when today's tokens are below the threshold percent", () => {
    const days = [day("2026-05-01", "m", 100, ["a"]), day("2026-05-30", "m", 50, ["b"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("none");
    expect(w.percentOfPeak).toBeCloseTo(50, 6);
  });

  it("does not warn when there is no usage today, even with a high historical peak", () => {
    const days = [day("2026-05-01", "m", 1_000, ["a"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("none");
    expect(w.todayTokens).toBe(0);
  });

  it("does not warn on a first-ever day with no prior history to compare against", () => {
    const days = [day("2026-05-30", "m", 1_000, ["a"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("none");
    expect(w.peakTokens).toBe(0);
  });

  it("ignores days older than the trailing 30d window when finding the peak", () => {
    const days = [day("2026-03-01", "m", 1_000_000, ["old"]), day("2026-05-30", "m", 90, ["b"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("none");
    expect(w.peakTokens).toBe(0);
  });

  it("sums multiple models on the same day when finding the peak, not just one model", () => {
    const days = [
      day("2026-05-01", "model-a", 60, ["a"]),
      day("2026-05-01", "model-b", 40, ["a2"]),
      day("2026-05-30", "model-a", 90, ["b"]),
    ];
    const w = computeUsageWarning(days, NOW3);
    expect(w.peakTokens).toBe(100);
  });

  it("respects a custom threshold percent", () => {
    const days = [day("2026-05-01", "m", 100, ["a"]), day("2026-05-30", "m", 50, ["b"])];
    expect(computeUsageWarning(days, NOW3, 40).level).toBe("warning");
    expect(computeUsageWarning(days, NOW3, 60).level).toBe("none");
  });

  it("defaults the threshold to USAGE_WARNING_THRESHOLD_PCT", () => {
    expect(USAGE_WARNING_THRESHOLD_PCT).toBe(80);
  });
});
