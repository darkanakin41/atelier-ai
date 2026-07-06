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

export type UsageStats = { days: DayModel[] };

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

function isoDate(ms: number): string {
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

export type EmailGroup = { email: string; days: DayModel[] };

export function groupUsageByEmail(entries: { email: string | null; days: DayModel[] }[]): EmailGroup[] {
  const map = new Map<string, DayModel[]>();
  for (const e of entries) {
    const key = e.email ?? "Unattributed";
    map.set(key, [...(map.get(key) ?? []), ...e.days]);
  }
  return [...map.entries()].map(([email, days]) => ({ email, days }));
}
