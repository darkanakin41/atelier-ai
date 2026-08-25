import { describe, it, expect } from "vitest";
import { costFor, modelColor, modelLabel, tierChartColor, tierFor } from "./modelPricing";

const tokens = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 };

describe("tierFor", () => {
  it("matches model ids by substring", () => {
    expect(tierFor("claude-opus-4-8")).toBe("opus");
    expect(tierFor("claude-sonnet-4-6")).toBe("sonnet");
    expect(tierFor("claude-haiku-4-5-20251001")).toBe("haiku");
    expect(tierFor("gpt-4")).toBeNull();
  });
});

describe("modelLabel", () => {
  it("renders a version-aware, tier-cased label", () => {
    expect(modelLabel("claude-opus-4-8")).toBe("Opus 4.8");
    expect(modelLabel("claude-opus-4-7")).toBe("Opus 4.7");
    expect(modelLabel("claude-sonnet-4-6")).toBe("Sonnet 4.6");
    expect(modelLabel("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
  });
  it("passes unknown ids through verbatim", () => {
    expect(modelLabel("mystery-model")).toBe("mystery-model");
  });
});

describe("modelColor", () => {
  it("returns the palette color for a known tier", () => {
    expect(modelColor("claude-sonnet-4-6")).toBe("#06b6d4");
    expect(modelColor("claude-opus-4-8")).toBe("#6366f1");
    expect(modelColor("claude-haiku-4-5-20251001")).toBe("#10b981");
  });
  it("returns amber for an unknown model", () => {
    expect(modelColor("mystery-model")).toBe("#f59e0b");
  });
});

describe("tierChartColor", () => {
  it("returns the chart token for a known tier", () => {
    expect(tierChartColor("claude-opus-4-8")).toBe("var(--violet)");
    expect(tierChartColor("claude-sonnet-4-6")).toBe("var(--sky)");
    expect(tierChartColor("claude-haiku-4-5-20251001")).toBe("var(--pulse)");
  });
  it("returns the amber token for an unknown model", () => {
    expect(tierChartColor("mystery-model")).toBe("var(--signal-amber)");
  });
});

describe("costFor", () => {
  it("prices 1M input tokens at the tier input rate", () => {
    expect(costFor("claude-sonnet-4-6", tokens)).toBeCloseTo(3, 6);
    expect(costFor("claude-opus-4-8", tokens)).toBeCloseTo(15, 6);
  });
  it("returns null for unknown models", () => {
    expect(costFor("mystery-model", tokens)).toBeNull();
  });
  it("sums all token types", () => {
    const t = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheCreationTokens: 1_000_000, messages: 1 };
    // sonnet: 3 + 15 + 0.3 + 3.75 = 22.05
    expect(costFor("claude-sonnet-4-6", t)).toBeCloseTo(22.05, 6);
  });
});
