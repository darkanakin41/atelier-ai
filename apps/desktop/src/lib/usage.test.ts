import { describe, it, expect } from "vitest";
import {
  filterDays,
  filterFileUsage,
  sumTotals,
  byModel,
  distinctSessions,
  costForDays,
  emptyTotals,
  computeUsageWarning,
  sessionRows,
  USAGE_WARNING_THRESHOLD_PCT,
  dailyTrend,
  spendComparisonToday,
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

describe("sessionRows", () => {
  const accounts = [{ id: "acc-1", label: "Work" }];

  it("builds one row per file with resolved workspace and account labels", () => {
    const files: FileUsage[] = [
      { sessionId: "s1", days: [day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["s1"])] },
    ];
    const rows = sessionRows(files, { s1: "Frontend" }, { s1: "acc-1" }, accounts);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sessionId: "s1",
      workspaceLabel: "Frontend",
      accountLabel: "Work",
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
      },
    ];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].models).toEqual(["claude-opus-4-8", "claude-sonnet-4-6"]);
  });

  it("falls back to Unattributed when a session has no workspace or account mapping", () => {
    const files: FileUsage[] = [{ sessionId: "s1", days: [day("2026-05-30", "m", 1, ["s1"])] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].workspaceLabel).toBe("Unattributed");
    expect(rows[0].accountLabel).toBe("Unattributed");
  });

  it("falls back to Unattributed for a null sessionId", () => {
    const files: FileUsage[] = [{ sessionId: null, days: [day("2026-05-30", "m", 1, [])] }];
    const rows = sessionRows(files, {}, {}, accounts);
    expect(rows[0].workspaceLabel).toBe("Unattributed");
    expect(rows[0].accountLabel).toBe("Unattributed");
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

describe("spendComparisonToday", () => {
  const NOW = Date.parse("2026-05-30T12:00:00Z");

  it("computes today's spend against the mean of the prior 7 days", () => {
    const priorDays = ["2026-05-23", "2026-05-24", "2026-05-25", "2026-05-26", "2026-05-27", "2026-05-28", "2026-05-29"].map(
      (date, i) => day(date, "claude-sonnet-4-6", 1_000_000, [`s${i}`]), // $3/day
    );
    const days = [day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["t"]), ...priorDays]; // today: $3
    const c = spendComparisonToday(days, NOW);
    expect(c.today).toBeCloseTo(3, 6);
    expect(c.avg7d).toBeCloseTo(3, 6);
    expect(c.pctChange).toBeCloseTo(0, 6);
  });

  it("divides the baseline by the full 7-day window, not just the days with usage", () => {
    // Only one day of usage ($21) in the trailing 7-day window before today —
    // the other 6 days are real $0 days, so the average must be 21/7 = $3,
    // not 21/1 = $21.
    const days = [day("2026-05-30", "claude-sonnet-4-6", 1_000_000, ["t"]), day("2026-05-29", "claude-sonnet-4-6", 7_000_000, ["a"])];
    const c = spendComparisonToday(days, NOW);
    expect(c.avg7d).toBeCloseTo(3, 6);
  });

  it("excludes today from its own baseline average", () => {
    const days = [day("2026-05-30", "claude-sonnet-4-6", 10_000_000, ["t"])];
    const c = spendComparisonToday(days, NOW);
    expect(c.avg7d).toBe(0);
    expect(c.pctChange).toBeNull();
  });

  it("reports zero spend today when there is none", () => {
    const days = [day("2026-05-29", "claude-sonnet-4-6", 1_000_000, ["a"])];
    const c = spendComparisonToday(days, NOW);
    expect(c.today).toBe(0);
    expect(c.pctChange).toBeCloseTo(-100, 6);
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
