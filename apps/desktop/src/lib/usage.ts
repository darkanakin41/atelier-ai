import { invoke } from "@tauri-apps/api/core";
import { costFor } from "./modelPricing";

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

export type FileUsage = { sessionId: string | null; days: DayModel[] };

export type UsageStats = { days: DayModel[]; files: FileUsage[] };

export type Window = "today" | "7d" | "30d" | "all";

export function readLocalUsage(): Promise<UsageStats> {
  return invoke<UsageStats>("read_local_usage");
}

export function readRemoteUsage(host: string): Promise<UsageStats> {
  return invoke<UsageStats>("read_remote_usage", { host });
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

export function filterDays(days: DayModel[], window: Window, now: number): DayModel[] {
  if (window === "all") return days;
  if (window === "today") {
    const today = isoDate(now);
    return days.filter((d) => d.date === today);
  }
  const span = window === "7d" ? 7 : 30;
  const cutoff = isoDate(now - span * 86_400_000);
  return days.filter((d) => d.date >= cutoff);
}

// Same window filter as filterDays, applied per-file so files with no days
// left in the window drop out entirely (their sessionId would otherwise
// contribute an empty entry to a by-account grouping).
export function filterFileUsage(files: FileUsage[], window: Window, now: number): FileUsage[] {
  return files
    .map((f) => ({ ...f, days: filterDays(f.days, window, now) }))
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

export function costForDays(days: DayModel[]): { total: number; hasUnpriced: boolean } {
  let total = 0;
  let hasUnpriced = false;
  for (const m of byModel(days)) {
    const c = costFor(m.model, m.totals);
    if (c === null) hasUnpriced = true;
    else total += c;
  }
  return { total, hasUnpriced };
}

// Claude Code exposes no plan/rate-limit API via the local usage files, so
// "close to the limit" is approximated relative to the user's own recent
// history: today counts as heavy usage once its token total reaches
// USAGE_WARNING_THRESHOLD_PCT of the busiest day in the trailing 30 days
// (today excluded, so a single big day can't chase itself). No history (or
// no usage yet today) means nothing to compare against, so no warning fires.
export const USAGE_WARNING_THRESHOLD_PCT = 80;

export type UsageWarning = {
  level: "none" | "warning";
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
  thresholdPct: number = USAGE_WARNING_THRESHOLD_PCT,
): UsageWarning {
  const today = isoDate(now);
  const todayTokens = totalTokens(sumTotals(days.filter((d) => d.date === today)));
  const peakTokens = peakDayTokens(filterDays(days, "30d", now).filter((d) => d.date !== today));

  if (todayTokens === 0 || peakTokens === 0) {
    return { level: "none", percentOfPeak: 0, todayTokens, peakTokens };
  }
  const percentOfPeak = (todayTokens / peakTokens) * 100;
  return {
    level: percentOfPeak >= thresholdPct ? "warning" : "none",
    percentOfPeak,
    todayTokens,
    peakTokens,
  };
}

export type SessionRow = {
  sessionId: string;
  workspaceLabel: string;
  accountLabel: string;
  models: string[];
  totals: UsageTotals;
  cost: { total: number; hasUnpriced: boolean };
  lastActive: string;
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

export type SpendComparison = {
  today: number;
  avg7d: number;
  // null when there's no trailing average to compare against yet.
  pctChange: number | null;
};

const SPEND_BASELINE_DAYS = 7;

// Compares today's spend against the mean daily spend of the 7 days before
// today (today itself excluded, so a heavy day can't inflate its own
// baseline). Divides by the fixed 7-day window, not by however many of those
// days happen to have usage — a day with none is a real $0 day, not a
// missing data point, so it must pull the average down rather than being
// skipped.
export function spendComparisonToday(days: DayModel[], now: number): SpendComparison {
  const today = isoDate(now);
  const todayCost = costForDays(days.filter((d) => d.date === today)).total;

  const baselineDays = filterDays(days, "7d", now).filter((d) => d.date !== today);
  const avg7d = costForDays(baselineDays).total / SPEND_BASELINE_DAYS;
  const pctChange = avg7d > 0 ? ((todayCost - avg7d) / avg7d) * 100 : null;
  return { today: todayCost, avg7d, pctChange };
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

// One row per transcript file (i.e. per Claude session), attributing tokens
// to the workspace and managed account resolved for that session. Sessions
// absent from either map (launched outside Atelier, or whose workspace/
// account has since been removed) render as "Unattributed".
export function sessionRows(
  files: FileUsage[],
  workspaceMap: Record<string, string>,
  accountMap: Record<string, string>,
  accounts: { id: string; label: string }[],
): SessionRow[] {
  const labelById = new Map(accounts.map((a) => [a.id, a.label]));
  return files.map((f, i) => {
    const workspaceLabel = f.sessionId ? (workspaceMap[f.sessionId] ?? "Unattributed") : "Unattributed";
    const accountId = f.sessionId ? accountMap[f.sessionId] : undefined;
    const accountLabel = accountId ? (labelById.get(accountId) ?? accountId) : "Unattributed";
    const models = [...new Set(f.days.map((d) => d.model))].sort();
    const lastActive = f.days.reduce((max, d) => (d.date > max ? d.date : max), "");
    return {
      sessionId: f.sessionId ?? `unattributed-${i}`,
      workspaceLabel,
      accountLabel,
      models,
      totals: sumTotals(f.days),
      cost: costForDays(f.days),
      lastActive,
    };
  });
}
