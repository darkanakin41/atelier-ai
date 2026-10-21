import { invoke } from "@tauri-apps/api/core";
import type { AgentId } from "@/lib/agents";
import type { Session } from "@/lib/workspaceTypes";
import { costForDays, fmtCost, fmtTokens, sumTotals, totalTokens, type CostBreakdown, type DayModel } from "@/lib/usage";
import type { ChipTone } from "@/components/atoms/Chip";

export type SessionStats = {
  startedAt: string | null;
  lastPromptAt: string | null;
  lastTurnDurationMs: number | null;
  lastTurnEndedAt: string | null;
  latestModel: string | null;
  latestContextTokens: number | null;
  days: DayModel[];
};

// `version` is an opaque stamp of the transcript and its subagent files;
// passing it back lets the backend answer "unchanged" when none changed.
// `days` includes the subagents' spending, the other fields are the parent's.
export type SessionStatsRead =
  | { kind: "missing" }
  | { kind: "unchanged" }
  | { kind: "fresh"; version: string | null; stats: SessionStats };

export function readSessionStats(
  claudeSessionId: string,
  remoteHost: string | undefined,
  knownVersion: string | undefined,
  configDir?: string,
): Promise<SessionStatsRead> {
  return remoteHost
    ? invoke<SessionStatsRead>("read_remote_session_stats", { host: remoteHost, sessionId: claudeSessionId, knownVersion, configDir: configDir ?? null })
    : invoke<SessionStatsRead>("read_local_session_stats", { sessionId: claudeSessionId, knownVersion, configDir: configDir ?? null });
}

// Frees the backend's cached parse of a closed pane's transcript.
export function forgetSessionStats(claudeSessionId: string): Promise<void> {
  return invoke("forget_session_stats", { sessionId: claudeSessionId });
}

// Only Claude Code writes transcripts under its config dir's projects/; other agents'
// panes also carry a claudeSessionId (see makeSession) that never resolves.
export function statsSessionId(session: Session, agentId: AgentId): string | undefined {
  return session.kind === "agent" && agentId === "claude" ? session.claudeSessionId : undefined;
}

export const DEFAULT_CONTEXT_WINDOW = 200_000;
export const EXTENDED_CONTEXT_WINDOW = 1_000_000;

// Transcripts record the bare model id, never whether the 1M-context variant
// was selected, so a "[1m]" suffix or a context already past the default
// window is the only evidence of the extended one.
function isExplicitExtendedContextModel(model: string): boolean {
  return model.toLowerCase().includes("[1m]");
}

export function contextWindowFor(model: string, contextTokens: number): number {
  return isExplicitExtendedContextModel(model) || contextTokens > DEFAULT_CONTEXT_WINDOW
    ? EXTENDED_CONTEXT_WINDOW
    : DEFAULT_CONTEXT_WINDOW;
}

export const CONTEXT_WARNING_PCT = 80;
export const CONTEXT_DANGER_PCT = 95;

export function contextTone(pct: number): ChipTone {
  if (pct >= CONTEXT_DANGER_PCT) return "danger";
  if (pct >= CONTEXT_WARNING_PCT) return "warning";
  return "neutral";
}

export type SessionStatsSummary = {
  elapsedMs: number | null;
  lastTurnMs: number | null;
  currentTurnMs: number | null;
  tokens: number;
  cost: CostBreakdown;
  model: string | null;
  // `estimated` unless the model id itself declares the window ("[1m]").
  context: { tokens: number; window: number; pct: number; estimated: boolean } | null;
};

function since(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.max(0, now - t);
}

// A turn interrupted with Esc never writes its turn_duration line, so a
// prompt newer than the last recorded turn end only counts as "in progress"
// while the pane itself reports working.
export function summarizeSessionStats(stats: SessionStats, now: number, working: boolean): SessionStatsSummary {
  const promptAt = stats.lastPromptAt ? Date.parse(stats.lastPromptAt) : NaN;
  const endedAt = stats.lastTurnEndedAt ? Date.parse(stats.lastTurnEndedAt) : NaN;
  const turnOpen = !Number.isNaN(promptAt) && (Number.isNaN(endedAt) || promptAt > endedAt);
  const contextTokens = stats.latestContextTokens;
  const model = stats.latestModel ?? "";
  const window = contextTokens !== null ? contextWindowFor(model, contextTokens) : null;
  return {
    elapsedMs: since(stats.startedAt, now),
    lastTurnMs: stats.lastTurnDurationMs,
    currentTurnMs: working && turnOpen ? since(stats.lastPromptAt, now) : null,
    tokens: totalTokens(sumTotals(stats.days)),
    cost: costForDays(stats.days),
    model: stats.latestModel,
    context:
      contextTokens !== null && window !== null
        ? {
            tokens: contextTokens,
            window,
            pct: Math.min(100, (contextTokens / window) * 100),
            estimated: !isExplicitExtendedContextModel(model),
          }
        : null,
  };
}

export function fmtDuration(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function fmtSessionCost(cost: CostBreakdown): string {
  return cost.hasUnpriced ? "unpriced" : fmtCost(cost.total);
}

export function fmtContextPct(context: NonNullable<SessionStatsSummary["context"]>): string {
  return `${Math.round(context.pct)}%`;
}

// The compact, always-visible line: context fill first (the number a user
// acts on), then spend.
export function compactStatsParts(summary: SessionStatsSummary): string[] {
  return [
    ...(summary.context ? [`ctx ${fmtContextPct(summary.context)}`] : []),
    fmtSessionCost(summary.cost),
  ];
}

export function statsBreakdown(summary: SessionStatsSummary): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (summary.context) {
    rows.push({
      label: "Context",
      value: `${fmtContextPct(summary.context)} (${fmtTokens(summary.context.tokens)} / ${fmtTokens(summary.context.window)}${summary.context.estimated ? " est." : ""})`,
    });
  }
  rows.push({ label: "Tokens", value: fmtTokens(summary.tokens) });
  rows.push({
    label: "Est. cost",
    value: summary.cost.hasUnpriced ? `unpriced (${summary.cost.unpricedModels.join(", ")})` : fmtCost(summary.cost.total),
  });
  if (summary.currentTurnMs !== null) rows.push({ label: "Current turn", value: fmtDuration(summary.currentTurnMs) });
  if (summary.lastTurnMs !== null) rows.push({ label: "Last turn", value: fmtDuration(summary.lastTurnMs) });
  if (summary.elapsedMs !== null) rows.push({ label: "Session age", value: fmtDuration(summary.elapsedMs) });
  if (summary.model) rows.push({ label: "Model", value: summary.model });
  return rows;
}

export function statusBarStatsParts(summary: SessionStatsSummary): string[] {
  const turn =
    summary.currentTurnMs !== null
      ? `turn ${fmtDuration(summary.currentTurnMs)}`
      : summary.lastTurnMs !== null
        ? `last turn ${fmtDuration(summary.lastTurnMs)}`
        : null;
  return [
    ...(summary.context ? [`ctx ${fmtContextPct(summary.context)}`] : []),
    `${fmtTokens(summary.tokens)} tok`,
    fmtSessionCost(summary.cost),
    ...(turn ? [turn] : []),
    ...(summary.elapsedMs !== null ? [`age ${fmtDuration(summary.elapsedMs)}`] : []),
  ];
}

export function statsBreakdownText(summary: SessionStatsSummary, separator: string): string {
  return statsBreakdown(summary)
    .map((r) => `${r.label}: ${r.value}`)
    .join(separator);
}
