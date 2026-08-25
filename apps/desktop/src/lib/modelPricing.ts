import type { UsageTotals } from "./usage";

type Price = { input: number; output: number; cacheRead: number; cacheCreation: number }; // USD per 1M tokens

const TIER_PRICES = {
  opus: { input: 15, output: 75, cacheRead: 1.5, cacheCreation: 18.75 },
  sonnet: { input: 3, output: 15, cacheRead: 0.3, cacheCreation: 3.75 },
  haiku: { input: 1, output: 5, cacheRead: 0.1, cacheCreation: 1.25 },
} satisfies Record<string, Price>;

export type Tier = keyof typeof TIER_PRICES;

export function tierFor(model: string): Tier | null {
  const m = model.toLowerCase();
  if (m.includes("opus")) return "opus";
  if (m.includes("sonnet")) return "sonnet";
  if (m.includes("haiku")) return "haiku";
  return null;
}

// Mirrors claude-cube's MODEL_COLORS palette so the bars feel familiar.
const TIER_COLOR: Record<Tier, string> = {
  opus: "#6366f1",
  sonnet: "#06b6d4",
  haiku: "#10b981",
};

/** Deterministic bar color per model tier (unknown → amber). */
export function modelColor(model: string): string {
  const tier = tierFor(model);
  return tier ? TIER_COLOR[tier] : "#f59e0b";
}

// Theme-aware counterpart to modelColor's fixed hex palette, for charts that
// need to track --violet/--sky/--pulse/--signal-amber rather than a literal
// color (e.g. across light/dark or a custom terminal theme).
const TIER_CHART_COLOR: Record<Tier, string> = {
  opus: "var(--violet)",
  sonnet: "var(--sky)",
  haiku: "var(--pulse)",
};

/** Deterministic chart color per model tier (unknown → --signal-amber). */
export function tierChartColor(model: string): string {
  const tier = tierFor(model);
  return tier ? TIER_CHART_COLOR[tier] : "var(--signal-amber)";
}

/**
 * Friendly, version-aware label: `claude-opus-4-8` → `Opus 4.8`,
 * `claude-haiku-4-5-20251001` → `Haiku 4.5`. Unknown ids pass through verbatim.
 */
export function modelLabel(model: string): string {
  const tier = tierFor(model);
  if (!tier) return model;
  const name = tier[0].toUpperCase() + tier.slice(1);
  const version = model.match(/-(\d+)-(\d+)/);
  return version ? `${name} ${version[1]}.${version[2]}` : name;
}

/** Estimated USD, or null if the model has no known price. */
export function costFor(model: string, t: UsageTotals): number | null {
  const tier = tierFor(model);
  if (!tier) return null;
  const p = TIER_PRICES[tier];
  return (
    (t.inputTokens * p.input +
      t.outputTokens * p.output +
      t.cacheReadTokens * p.cacheRead +
      t.cacheCreationTokens * p.cacheCreation) /
    1_000_000
  );
}
