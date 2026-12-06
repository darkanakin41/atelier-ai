import { describe, it, expect } from "vitest";
import {
  filterDays,
  filterFileUsage,
  previousWindowDays,
  periodDelta,
  budgetProjection,
  chartScale,
  sumTotals,
  byModel,
  distinctSessions,
  costForDays,
  emptyTotals,
  computeUsageWarning,
  sessionRows,
  dailyTrend,
  workspaceCostRollup,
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
  it("month keeps only days in the current calendar month to date", () => {
    expect(filterDays(days, "month", NOW).map((d) => d.date).sort()).toEqual(["2026-05-20", "2026-05-30"]);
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
    expect(c.unpricedModels).toEqual(["mystery"]);
  });
});

describe("filterFileUsage", () => {
  const NOW2 = Date.parse("2026-05-30T12:00:00Z");
  const files: FileUsage[] = [
    { sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])], subagents: [] },
    { sessionId: "s2", days: [day("2026-04-01", "m", 1, ["s2"])], subagents: [] },
  ];

  it("keeps files with at least one day inside the window", () => {
    const filtered = filterFileUsage(files, "today", NOW2);
    expect(filtered).toEqual([files[0]]);
  });

  it("drops a file whose days all fall outside the window", () => {
    const filtered = filterFileUsage(files, "today", NOW2);
    expect(filtered.find((f) => f.sessionId === "s2")).toBeUndefined();
  });

  it("'month' keeps files with a day in the current calendar month", () => {
    expect(filterFileUsage(files, "month", NOW2)).toEqual([files[0]]);
  });

  it("windows each subagent's share too, dropping subagents with nothing left", () => {
    const inWindow = [day("2026-05-30", "m", 2, ["s1"])];
    const withSubagents: FileUsage[] = [
      {
        sessionId: "s1",
        days: [day("2026-05-30", "m", 3, ["s1"]), day("2026-04-01", "m", 1, ["s1"])],
        subagents: [inWindow, [day("2026-04-01", "m", 1, ["s1"])]],
      },
    ];
    expect(filterFileUsage(withSubagents, "today", NOW2)).toEqual([
      { sessionId: "s1", days: [withSubagents[0].days[0]], subagents: [inWindow] },
    ]);
  });
});

describe("previousWindowDays", () => {
  const NOW4 = Date.parse("2026-05-30T12:00:00Z");

  it("today: returns yesterday only", () => {
    const days = [day("2026-05-30", "m", 1, ["a"]), day("2026-05-29", "m", 1, ["b"]), day("2026-05-28", "m", 1, ["c"])];
    expect(previousWindowDays(days, "today", NOW4).map((d) => d.date)).toEqual(["2026-05-29"]);
  });

  it("7d: returns the same 8-day span (matching filterDays' inclusive cutoff) immediately before the current window", () => {
    const days = Array.from({ length: 21 }, (_, i) => {
      const d = new Date(NOW4);
      d.setDate(d.getDate() - i);
      return day(d.toISOString().slice(0, 10), "m", 1, [`s${i}`]);
    });
    // filterDays("7d") keeps today plus the 7 days before it — 8 calendar
    // days (2026-05-23..2026-05-30) — so the previous period must be the
    // same 8-day span immediately before that, with no gap and no overlap.
    const prev = previousWindowDays(days, "7d", NOW4).map((d) => d.date).sort();
    expect(prev).toHaveLength(8);
    expect(prev[0]).toBe("2026-05-15");
    expect(prev[7]).toBe("2026-05-22");
    expect(filterDays(days, "7d", NOW4).map((d) => d.date)).not.toContain("2026-05-22");
  });

  it("30d: returns the same 31-day span immediately before the current window", () => {
    const days = Array.from({ length: 62 }, (_, i) => {
      const d = new Date(NOW4);
      d.setDate(d.getDate() - i);
      return day(d.toISOString().slice(0, 10), "m", 1, [`s${i}`]);
    });
    const prev = previousWindowDays(days, "30d", NOW4).map((d) => d.date).sort();
    expect(prev).toHaveLength(31);
    const expectedFirst = new Date(NOW4);
    expectedFirst.setDate(expectedFirst.getDate() - 61);
    const expectedLast = new Date(NOW4);
    expectedLast.setDate(expectedLast.getDate() - 31);
    expect(prev[0]).toBe(expectedFirst.toISOString().slice(0, 10));
    expect(prev[30]).toBe(expectedLast.toISOString().slice(0, 10));
  });

  it("month: returns the same elapsed-days range in the previous calendar month", () => {
    const days = [day("2026-04-15", "m", 1, ["a"]), day("2026-04-30", "m", 1, ["b"]), day("2026-05-01", "m", 1, ["c"])];
    // NOW4 is 2026-05-30 → previous month's equivalent range is 2026-04-01..2026-04-30
    expect(previousWindowDays(days, "month", NOW4).map((d) => d.date).sort()).toEqual(["2026-04-15", "2026-04-30"]);
  });

  it("month: clamps the cutoff to the previous month's last day instead of overflowing into the current month", () => {
    // Asking on the 31st about a 30-day previous month must not roll the
    // cutoff forward into May.
    const now = Date.parse("2026-05-31T12:00:00Z");
    const days = [day("2026-04-30", "m", 1, ["a"]), day("2026-05-01", "m", 1, ["b"])];
    expect(previousWindowDays(days, "month", now).map((d) => d.date)).toEqual(["2026-04-30"]);
  });
});

describe("periodDelta", () => {
  it("computes current, previous, and pctChange", () => {
    const current = [day("2026-05-30", "m", 10, ["a"])];
    const previous = [day("2026-05-29", "m", 5, ["b"])];
    const metric = (ds: DayModel[]) => sumTotals(ds).inputTokens;
    expect(periodDelta(current, previous, metric)).toEqual({ current: 10, previous: 5, pctChange: 100 });
  });

  it("pctChange is null when there is no previous-period baseline", () => {
    const current = [day("2026-05-30", "m", 10, ["a"])];
    const metric = (ds: DayModel[]) => sumTotals(ds).inputTokens;
    expect(periodDelta(current, [], metric).pctChange).toBeNull();
  });
});

describe("emptyTotals", () => {
  it("is all zero", () => {
    expect(emptyTotals()).toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 0 });
  });
});

describe("budgetProjection", () => {
  it("computes month-to-date percent, full-month projection and expected pace", () => {
    const now = new Date(2026, 11, 10, 12).getTime();
    const result = budgetProjection(50, 100, now);
    expect(result.pct).toBe(50);
    expect(result.expectedPct).toBeCloseTo((10 / 31) * 100);
    expect(result.projected).toBeCloseTo(155);
  });

  it("returns a zero percent for a zero budget without dividing by it", () => {
    const result = budgetProjection(50, 0, Date.now());
    expect(result.pct).toBe(0);
    expect(result.projected).toBeGreaterThanOrEqual(50);
  });
});

describe("chartScale", () => {
  it("rounds the top tick up to a readable value", () => {
    const scale = chartScale(3, 4);
    expect(scale.max).toBeGreaterThanOrEqual(3);
    expect(scale.ticks).toHaveLength(4);
    expect(scale.ticks[0]).toBe(0);
    expect(scale.ticks[scale.ticks.length - 1]).toBe(scale.max);
  });

  it("uses nice steps for large values", () => {
    const scale = chartScale(1_000_000, 4);
    expect(scale.max % 500_000).toBe(0);
    expect(scale.max).toBeGreaterThanOrEqual(1_000_000);
  });

  it("never returns a zero-height scale for empty data", () => {
    const scale = chartScale(0, 4);
    expect(scale.max).toBeGreaterThan(0);
    expect(scale.ticks[1]).toBeGreaterThan(0);
  });
});

describe("computeUsageWarning", () => {
  const NOW3 = Date.parse("2026-05-30T12:00:00Z");

  it("is approaching once today's tokens reach the approaching percent of the trailing-30d peak day", () => {
    const days = [
      day("2026-05-01", "m", 100, ["a"]), // peak day within the 30d window
      day("2026-05-30", "m", 75, ["b"]), // today: 75% of peak, above the 70% default approaching threshold
    ];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("approaching");
    expect(w.todayTokens).toBe(75);
    expect(w.peakTokens).toBe(100);
    expect(w.percentOfPeak).toBeCloseTo(75, 6);
  });

  it("is exhausted once today's tokens reach the exhausted percent of the trailing-30d peak day", () => {
    const days = [day("2026-05-01", "m", 100, ["a"]), day("2026-05-30", "m", 96, ["b"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("exhausted");
  });

  it("is ok when today's tokens are below the approaching percent", () => {
    const days = [day("2026-05-01", "m", 100, ["a"]), day("2026-05-30", "m", 50, ["b"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("ok");
    expect(w.percentOfPeak).toBeCloseTo(50, 6);
  });

  it("is ok when there is no usage today, even with a high historical peak", () => {
    const days = [day("2026-05-01", "m", 1_000, ["a"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("ok");
    expect(w.todayTokens).toBe(0);
  });

  it("is ok on a first-ever day with no prior history to compare against", () => {
    const days = [day("2026-05-30", "m", 1_000, ["a"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("ok");
    expect(w.peakTokens).toBe(0);
  });

  it("ignores days older than the trailing 30d window when finding the peak", () => {
    const days = [day("2026-03-01", "m", 1_000_000, ["old"]), day("2026-05-30", "m", 90, ["b"])];
    const w = computeUsageWarning(days, NOW3);
    expect(w.level).toBe("ok");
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

  it("respects custom threshold percents", () => {
    const days = [day("2026-05-01", "m", 100, ["a"]), day("2026-05-30", "m", 50, ["b"])];
    expect(computeUsageWarning(days, NOW3, 40).level).toBe("approaching");
    expect(computeUsageWarning(days, NOW3, 60).level).toBe("ok");
  });

});

describe("sessionRows", () => {
  const accounts = [{ id: "acc-1", label: "Work" }];

  it("builds one row per file with resolved workspace and account labels", () => {
    const files: FileUsage[] = [
      { sessionId: "s1", days: [day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["s1"])], subagents: [] },
    ];
    const rows = sessionRows(files, { s1: "Frontend" }, { s1: "acc-1" }, accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId: "s1",
      workspaceLabel: "Frontend",
      accountLabel: "Work",
      accountLabelSource: "managed",
      models: ["claude-sonnet-4-6"],
      lastActive: "2026-05-30",
    });
    expect(rows[0].cost.total).toBeCloseTo(3, 6);
  });

  it("lists distinct models across a session's days, sorted", () => {
    const files: FileUsage[] = [
      {
        sessionId: "s1",
        days: [
          day("2026-05-29", "claude-opus-4-8", 1, ["s1"]),
          day("2026-05-30", "claude-sonnet-4-6", 1, ["s1"]),
        ],
        subagents: [],
      },
    ];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].models).toEqual(["claude-opus-4-8", "claude-sonnet-4-6"]);
  });

  it("falls back to Unattributed workspace and Unknown account when a session has no mapping", () => {
    const files: FileUsage[] = [{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])], subagents: [] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].workspaceLabel).toBe("Unattributed");
    expect(rows[0].accountLabel).toBe("Unknown");
    expect(rows[0].accountLabelSource).toBe("unknown");
  });

  it("falls back to Unattributed/Unknown for a null sessionId", () => {
    const files: FileUsage[] = [{ sessionId: null, days: [day("2026-05-30", "m", 1, [])], subagents: [] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].workspaceLabel).toBe("Unattributed");
    expect(rows[0].accountLabel).toBe("Unknown");
  });

  it("falls through to the machine email when there is no managed account", () => {
    const files: FileUsage[] = [{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])], subagents: [] }];
    const rows = sessionRows(files, {}, {}, accounts, { s1: "dev@machine.local" });
    expect(rows[0].accountLabel).toBe("dev@machine.local");
    expect(rows[0].accountLabelSource).toBe("machine");
  });

  it("prefers the managed account label over the machine email", () => {
    const files: FileUsage[] = [{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])], subagents: [] }];
    const rows = sessionRows(files, {}, { s1: "acc-1" }, accounts, { s1: "dev@machine.local" });
    expect(rows[0].accountLabel).toBe("Work");
    expect(rows[0].accountLabelSource).toBe("managed");
  });

  it("resolves the machine label from the machine map, dashing when absent", () => {
    const files: FileUsage[] = [{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])], subagents: [] }];
    const withMachine = sessionRows(files, {}, {}, accounts, {}, { s1: "vps" });
    expect(withMachine[0].machineLabel).toBe("vps");
    const withoutMachine = sessionRows(files, {}, {}, accounts);
    expect(withoutMachine[0].machineLabel).toBe("—");
  });

  it("carries the file's raw per-day breakdown through for row expansion", () => {
    const days = [day("2026-05-30", "m", 1, ["s1"])];
    const files: FileUsage[] = [{ sessionId: "s1", days, subagents: [] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].days).toEqual(days);
  });

  it("counts the subagents folded into a session and their tokens", () => {
    const files: FileUsage[] = [
      {
        sessionId: "s1",
        days: [day("2026-05-30", "m", 60, ["s1"])],
        subagents: [[day("2026-05-30", "m", 20, ["s1"])], [day("2026-05-30", "m", 10, ["s1"])]],
      },
    ];
    const rows = sessionRows(files, { s1: "Frontend" }, {}, accounts);
    expect(rows[0]).toMatchObject({ workspaceLabel: "Frontend", subagentCount: 2, subagentTokens: 30 });
    expect(rows[0].totals.inputTokens).toBe(60);
  });

  it("reports no subagents for a session without any", () => {
    const rows = sessionRows([{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])], subagents: [] }], {}, {}, accounts);
    expect(rows[0]).toMatchObject({ subagentCount: 0, subagentTokens: 0 });
  });

  it("returns an empty array for empty files", () => {
    expect(sessionRows([], {}, {}, accounts)).toEqual([]);
  });
});

describe("dailyTrend", () => {
  const NOW = Date.parse("2026-05-30T12:00:00Z");

  it("returns one entry per day over the window, oldest first, with no gaps", () => {
    const trend = dailyTrend([], NOW, 5);
    expect(trend.map((t) => t.date)).toEqual([
      "2026-05-26",
      "2026-05-27",
      "2026-05-28",
      "2026-05-29",
      "2026-05-30",
    ]);
    expect(trend.every((t) => t.totalTokens === 0 && t.totalCost === 0 && t.sessionCount === 0)).toBe(true);
  });

  it("aggregates a day's usage by model", () => {
    const days = [
      day("2026-05-30", "claude-opus-4-8", 1_000_000, ["a"]),
      day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["b"]),
    ];
    const trend = dailyTrend(days, NOW, 1);
    expect(trend).toHaveLength(1);
    expect(trend[0].models.map((m) => m.model).sort()).toEqual(["claude-opus-4-8", "claude-sonnet-4-6"]);
    expect(trend[0].sessionCount).toBe(2);
    expect(trend[0].totalCost).toBeCloseTo(15 + 3, 6);
  });

  it("drops usage outside the window", () => {
    const days = [day("2026-01-01", "m", 1000, ["old"])];
    const trend = dailyTrend(days, NOW, 3);
    expect(trend.every((t) => t.totalTokens === 0)).toBe(true);
  });

  it("never produces a duplicate or skipped calendar date across a DST transition", () => {
    // Europe/Paris springs forward on 2026-03-29 (a 23h local day) — a naive
    // fixed-86_400_000ms step would either skip or repeat a date here.
    const originalTz = process.env.TZ;
    process.env.TZ = "Europe/Paris";
    try {
      const now = Date.parse("2026-03-31T10:00:00Z");
      const trend = dailyTrend([], now, 10);
      const dates = trend.map((t) => t.date);
      expect(new Set(dates).size).toBe(dates.length);
    } finally {
      process.env.TZ = originalTz;
    }
  });
});

describe("workspaceCostRollup", () => {
  const row = (workspaceLabel: string, cost: number) => ({ workspaceLabel, cost: { total: cost } });

  it("sums cost per workspace, sorted descending", () => {
    const rollup = workspaceCostRollup([row("A", 1), row("B", 5), row("A", 2)]);
    expect(rollup).toEqual([
      { label: "B", cost: 5 },
      { label: "A", cost: 3 },
    ]);
  });

  it("folds everything past topN into an Other bucket", () => {
    const rows = [row("A", 5), row("B", 4), row("C", 3), row("D", 2)];
    const rollup = workspaceCostRollup(rows, 2);
    expect(rollup).toEqual([
      { label: "A", cost: 5 },
      { label: "B", cost: 4 },
      { label: "Other", cost: 5, isOther: true },
    ]);
  });

  it("returns an empty array for no rows", () => {
    expect(workspaceCostRollup([])).toEqual([]);
  });
});
