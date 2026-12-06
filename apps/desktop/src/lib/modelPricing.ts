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

// Tracks the chart-series tokens rather than the status palette, so a trend
// line never reads as "done" or "needs you" and follows light/dark.
const TIER_CHART_COLOR: Record<Tier, string> = {
  opus: "var(--chart-3)",
  sonnet: "var(--chart-2)",
  haiku: "var(--chart-1)",
};

/** Deterministic chart color per model tier (unknown → --chart-4). */
export function tierChartColor(model: string): string {
  const tier = tierFor(model);
  return tier ? TIER_CHART_COLOR[tier] : "var(--chart-4)";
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
