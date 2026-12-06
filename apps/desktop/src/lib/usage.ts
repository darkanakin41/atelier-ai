import { invoke } from "@tauri-apps/api/core";
import { costFor } from "./modelPricing";
import { RATE_LIMIT_APPROACHING_PCT, RATE_LIMIT_EXHAUSTED_PCT, type RateLimitLevel } from "./rateLimits";

export type UsageTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  messages: number;
};

export type DayModel = {
  date: string;
  model: string;
  totals: UsageTotals;
  sessionIds: string[];
};

// One session's usage: `days` already includes its subagents' spending, and
// `subagents` holds each subagent's own share for the row's breakdown.
export type FileUsage = { sessionId: string | null; days: DayModel[]; subagents: DayModel[][] };

export type UsageStats = { days: DayModel[]; files: FileUsage[] };

// "all" was unbounded and meaningless as a cost figure (#358) — every range
// now maps to a concrete, comparable span. "month" is calendar-month-to-date
// (a billing-cycle proxy), not a rolling 30 days.
export type Window = "today" | "7d" | "30d" | "month";

export const WINDOW_LABELS: Record<Window, string> = {
  today: "today",
  "7d": "the last 7 days",
  "30d": "the last 30 days",
  month: "this month",
};

// configDirs: the machine's Claude account folders, scanned on top of the
// default ~/.claude/projects (see lib/claudeProfiles.ts).
export function readLocalUsage(configDirs: string[] = []): Promise<UsageStats> {
  return invoke<UsageStats>("read_local_usage", { configDirs });
}

export function readRemoteUsage(host: string, configDirs: string[] = []): Promise<UsageStats> {
  return invoke<UsageStats>("read_remote_usage", { host, configDirs });
}

export function emptyTotals(): UsageTotals {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 0 };
}

export function totalTokens(t: UsageTotals): number {
  return t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheCreationTokens;
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function fmtCost(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

/** Share of prompt tokens served from cache (0–100). 0 when there are none. */
export function cacheHitRate(t: UsageTotals): number {
  const prompt = t.inputTokens + t.cacheReadTokens + t.cacheCreationTokens;
  return prompt > 0 ? (t.cacheReadTokens / prompt) * 100 : 0;
}

export function isoDate(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function monthStart(ms: number): string {
  const d = new Date(ms);
  return isoDate(new Date(d.getFullYear(), d.getMonth(), 1).getTime());
}

export function filterDays(days: DayModel[], window: Window, now: number): DayModel[] {
  if (window === "today") {
    const today = isoDate(now);
    return days.filter((d) => d.date === today);
  }
  if (window === "month") {
    const cutoff = monthStart(now);
    return days.filter((d) => d.date >= cutoff);
  }
  const span = window === "7d" ? 7 : 30;
  const cutoff = isoDate(now - span * 86_400_000);
  return days.filter((d) => d.date >= cutoff);
}

// The equivalent preceding window for a "vs previous period" delta (#358):
// yesterday for "today", the same number of calendar days immediately before
// the current window for "7d"/"30d" (matching filterDays' own inclusive
// cutoff, which makes "7d" actually span 8 calendar days — today plus the 7
// before it — so the previous period must span the same 8, not 7), and the
// same elapsed-days-so-far range one calendar month back for "month" (a
// delta on day 5 of the month compares against days 1-5 of the previous
// month, not the whole thing).
export function previousWindowDays(days: DayModel[], window: Window, now: number): DayModel[] {
  if (window === "today") {
    const cutoff = isoDate(now - 86_400_000);
    return days.filter((d) => d.date === cutoff);
  }
  if (window === "month") {
    const d = new Date(now);
    const prevMonthEnd = new Date(d.getFullYear(), d.getMonth(), 0);
    const prevMonthStart = isoDate(new Date(prevMonthEnd.getFullYear(), prevMonthEnd.getMonth(), 1).getTime());
    // Clamp to the previous month's actual last day — a shorter previous
    // month (e.g. asking on May 31st about April) must not overflow the
    // cutoff back into the current window.
    const cutoffDay = Math.min(d.getDate(), prevMonthEnd.getDate());
    const prevMonthCutoff = isoDate(new Date(prevMonthEnd.getFullYear(), prevMonthEnd.getMonth(), cutoffDay).getTime());
    return days.filter((d2) => d2.date >= prevMonthStart && d2.date <= prevMonthCutoff);
  }
  const span = window === "7d" ? 7 : 30;
  const lastDay = isoDate(now - (span + 1) * 86_400_000);
  const firstDay = isoDate(now - (2 * span + 1) * 86_400_000);
  return days.filter((d) => d.date >= firstDay && d.date <= lastDay);
}

export type PeriodDelta = { current: number; previous: number; pctChange: number | null };

// Generic "vs previous period" comparison (#358) — used for both the spend
// and tokens stat tiles, parameterized by whatever total the caller wants
// to compare (cost, tokens, …). `pctChange` is null when there's no
// previous-period baseline to compare against yet.
export function periodDelta(currentDays: DayModel[], previousDays: DayModel[], metric: (days: DayModel[]) => number): PeriodDelta {
  const current = metric(currentDays);
  const previous = metric(previousDays);
  const pctChange = previous > 0 ? ((current - previous) / previous) * 100 : null;
  return { current, previous, pctChange };
}

// Month-to-date spend projected to the full month, plus where a linear pace
// would have put the user today — turns the budget meter from a bare "on
// track" into an honest "61% used, projecting $X" (F-04 / Usage finding).
export type BudgetProjection = { pct: number; projected: number; expectedPct: number };

export function budgetProjection(spent: number, budget: number, now: number): BudgetProjection {
  const pct = budget > 0 ? (spent / budget) * 100 : 0;
  const d = new Date(now);
  const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const elapsed = d.getDate() / daysInMonth;
  return {
    pct,
    projected: elapsed > 0 ? spent / elapsed : spent,
    expectedPct: elapsed * 100,
  };
}

// Rounds a chart's top tick up to a readable number (1/2/2.5/5/10 × 10ⁿ) so
// the y-axis labels are round values instead of fractions of the data's peak.
function niceStep(raw: number): number {
  const exponent = Math.floor(Math.log10(raw));
  const base = 10 ** exponent;
  const fraction = raw / base;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  return nice * base;
}

export function chartScale(maxValue: number, tickCount = 4): { max: number; ticks: number[] } {
  const steps = Math.max(1, tickCount - 1);
  const step = niceStep(Math.max(maxValue, 1) / steps);
  return {
    max: step * steps,
    ticks: Array.from({ length: tickCount }, (_, i) => step * i),
  };
}

// Same window filter as filterDays, applied per-file so files with no days
// left in the window drop out entirely (their sessionId would otherwise
// contribute an empty entry to a by-account grouping).
export function filterFileUsage(files: FileUsage[], window: Window, now: number): FileUsage[] {
  return files
    .map((f) => ({
      ...f,
      days: filterDays(f.days, window, now),
      subagents: f.subagents.map((days) => filterDays(days, window, now)).filter((days) => days.length > 0),
    }))
    .filter((f) => f.days.length > 0);
}

export function sumTotals(days: DayModel[]): UsageTotals {
  return days.reduce((acc, d) => {
    acc.inputTokens += d.totals.inputTokens;
    acc.outputTokens += d.totals.outputTokens;
    acc.cacheReadTokens += d.totals.cacheReadTokens;
    acc.cacheCreationTokens += d.totals.cacheCreationTokens;
    acc.messages += d.totals.messages;
    return acc;
  }, emptyTotals());
}

export function distinctSessions(days: DayModel[]): number {
  const s = new Set<string>();
  for (const d of days) for (const id of d.sessionIds) s.add(id);
  return s.size;
}

export type ModelUsage = { model: string; totals: UsageTotals };

export function byModel(days: DayModel[]): ModelUsage[] {
  const map = new Map<string, UsageTotals>();
  for (const d of days) {
    const t = map.get(d.model) ?? emptyTotals();
    t.inputTokens += d.totals.inputTokens;
    t.outputTokens += d.totals.outputTokens;
    t.cacheReadTokens += d.totals.cacheReadTokens;
    t.cacheCreationTokens += d.totals.cacheCreationTokens;
    t.messages += d.totals.messages;
    map.set(d.model, t);
  }
  return [...map.entries()].map(([model, totals]) => ({ model, totals })).sort((a, b) => a.model.localeCompare(b.model));
}

export type CostBreakdown = { total: number; hasUnpriced: boolean; unpricedModels: string[] };

export function costForDays(days: DayModel[]): CostBreakdown {
  let total = 0;
  const unpricedModels: string[] = [];
  for (const m of byModel(days)) {
    const c = costFor(m.model, m.totals);
    if (c === null) unpricedModels.push(m.model);
    else total += c;
  }
  return { total, hasUnpriced: unpricedModels.length > 0, unpricedModels };
}

// Claude Code exposes no plan/rate-limit API via the local usage files, so
// "close to the limit" is approximated relative to the user's own recent
// history: today's percent-of-peak plays the same role real quota percent
// does for `rateLimitLevel` (today excluded from the peak, so a single big
// day can't chase itself). No history (or no usage yet today) means nothing
// to compare against, so the level stays "ok". There's no known reset time
// for a heuristic peak, so this can never report "recovering" — only
// `useUsageWarning`'s real-quota branch can.
export type UsageWarning = {
  level: Exclude<RateLimitLevel, "recovering">;
  percentOfPeak: number;
  todayTokens: number;
  peakTokens: number;
};

function peakDayTokens(days: DayModel[]): number {
  const byDate = new Map<string, number>();
  for (const d of days) {
    byDate.set(d.date, (byDate.get(d.date) ?? 0) + totalTokens(d.totals));
  }
  return Math.max(0, ...byDate.values());
}

export function computeUsageWarning(
  days: DayModel[],
  now: number,
  approachingPct: number = RATE_LIMIT_APPROACHING_PCT,
  exhaustedPct: number = RATE_LIMIT_EXHAUSTED_PCT,
): UsageWarning {
  const today = isoDate(now);
  const todayTokens = totalTokens(sumTotals(days.filter((d) => d.date === today)));
  const peakTokens = peakDayTokens(filterDays(days, "30d", now).filter((d) => d.date !== today));

  if (todayTokens === 0 || peakTokens === 0) {
    return { level: "ok", percentOfPeak: 0, todayTokens, peakTokens };
  }
  const percentOfPeak = (todayTokens / peakTokens) * 100;
  const level: UsageWarning["level"] =
    percentOfPeak >= exhaustedPct ? "exhausted" : percentOfPeak >= approachingPct ? "approaching" : "ok";
  return { level, percentOfPeak, todayTokens, peakTokens };
}

// "managed" — resolved through a workspace's managed account (labelById).
// "machine" — fell through to the OS-level Claude account email for the
// machine the session ran on (rendered with a "(host default)" suffix).
// "unknown" — neither was available.
export type AccountLabelSource = "managed" | "machine" | "unknown";

export type SessionRow = {
  sessionId: string;
  workspaceLabel: string;
  accountLabel: string;
  accountLabelSource: AccountLabelSource;
  machineLabel: string;
  models: string[];
  totals: UsageTotals;
  cost: CostBreakdown;
  lastActive: string;
  days: DayModel[];
  subagentCount: number;
  subagentTokens: number;
};

export type DayTrend = {
  date: string;
  models: ModelUsage[];
  totalCost: number;
  totalTokens: number;
  sessionCount: number;
};

// One entry per calendar day over the trailing `windowDays` days (including
// today), oldest first, with no gaps — a day with no usage still gets an
// entry with zeroed totals so a stacked chart's x-axis stays evenly spaced.
export function dailyTrend(days: DayModel[], now: number, windowDays = 30): DayTrend[] {
  const byDate = new Map<string, DayModel[]>();
  for (const d of days) {
    const bucket = byDate.get(d.date);
    if (bucket) bucket.push(d);
    else byDate.set(d.date, [d]);
  }
  const result: DayTrend[] = [];
  const cursor = new Date(now);
  for (let i = windowDays - 1; i >= 0; i--) {
    // Step by calendar day via setDate, not a fixed 86_400_000ms offset — a
    // 23h/25h local day around a DST transition would otherwise skip or
    // duplicate a calendar date (and duplicate the React key it becomes).
    const d = new Date(cursor);
    d.setDate(d.getDate() - i);
    const date = isoDate(d.getTime());
    const dayEntries = byDate.get(date) ?? [];
    result.push({
      date,
      models: byModel(dayEntries),
      totalCost: costForDays(dayEntries).total,
      totalTokens: totalTokens(sumTotals(dayEntries)),
      sessionCount: distinctSessions(dayEntries),
    });
  }
  return result;
}


// `isOther` marks the synthetic trailing bucket — it folds multiple real
// workspaces together, so it isn't a valid `workspaceLabel` to filter the
// ledger by (and would silently collide with a workspace actually named
// "Other"). Consumers must treat it as display-only, never selectable.
export type WorkspaceCost = { label: string; cost: number; isOther?: true };

// Rolls session costs up by workspace, sorted descending, folding everything
// past the top `topN` into a trailing "Other" bucket.
export function workspaceCostRollup(rows: { workspaceLabel: string; cost: { total: number } }[], topN = 8): WorkspaceCost[] {
  const map = new Map<string, number>();
  for (const r of rows) {
    map.set(r.workspaceLabel, (map.get(r.workspaceLabel) ?? 0) + r.cost.total);
  }
  const sorted = [...map.entries()]
    .map(([label, cost]) => ({ label, cost }))
    .sort((a, b) => b.cost - a.cost);
  if (sorted.length <= topN) return sorted;
  const other = sorted.slice(topN).reduce((sum, w) => sum + w.cost, 0);
  return [...sorted.slice(0, topN), { label: "Other", cost: other, isOther: true }];
}

// One row per Claude session (its subagents folded in), attributing tokens
// to the workspace and account resolved for that session. Sessions absent
// from the workspace map (launched outside Atelier, or whose workspace has
// since been removed) render as "Unattributed" for the workspace column.
//
// The account column instead falls through a chain (#360): a workspace's
// managed account label, then the OS-level Claude account email for the
// machine the session ran on (`machineEmailBySession`), then "Unknown" —
// never straight to "Unattributed", since a machine email is a real,
// renderable fact about who ran the session even without a managed account.
export function sessionRows(
  files: FileUsage[],
  workspaceMap: Record<string, string>,
  accountMap: Record<string, string>,
  accounts: { id: string; label: string }[],
  machineEmailBySession: Record<string, string> = {},
  machineLabelBySession: Record<string, string> = {},
): SessionRow[] {
  const labelById = new Map(accounts.map((a) => [a.id, a.label]));
  return files.map((f, i) => {
    const workspaceLabel = f.sessionId ? (workspaceMap[f.sessionId] ?? "Unattributed") : "Unattributed";
    const accountId = f.sessionId ? accountMap[f.sessionId] : undefined;
    const managedLabel = accountId ? (labelById.get(accountId) ?? accountId) : undefined;
    const machineEmail = f.sessionId ? machineEmailBySession[f.sessionId] : undefined;
    const accountLabel = managedLabel ?? machineEmail ?? "Unknown";
    const accountLabelSource: AccountLabelSource = managedLabel ? "managed" : machineEmail ? "machine" : "unknown";
    const machineLabel = (f.sessionId ? machineLabelBySession[f.sessionId] : undefined) ?? "—";
    const models = [...new Set(f.days.map((d) => d.model))].sort();
    const lastActive = f.days.reduce((max, d) => (d.date > max ? d.date : max), "");
    return {
      sessionId: f.sessionId ?? `unattributed-${i}`,
      workspaceLabel,
      accountLabel,
      accountLabelSource,
      machineLabel,
      models,
      totals: sumTotals(f.days),
      cost: costForDays(f.days),
      lastActive,
      days: f.days,
      subagentCount: f.subagents.length,
      subagentTokens: totalTokens(sumTotals(f.subagents.flat())),
    };
  });
}
