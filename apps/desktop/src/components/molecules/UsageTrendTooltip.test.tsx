import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageTrendTooltip } from "./UsageTrendTooltip";
import type { DayTrend } from "@/lib/usage";

const totals = (input: number) => ({ inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 });

describe("UsageTrendTooltip", () => {
  it("renders the day's date", () => {
    const day: DayTrend = { date: "2026-05-30", models: [], totalCost: 0, totalTokens: 0, sessionCount: 0 };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("2026-05-30")).toBeInTheDocument();
  });

  it("renders tokens and cost for a known model", () => {
    const day: DayTrend = {
      date: "2026-05-30",
      models: [{ model: "claude-sonnet-4-6", totals: totals(1_000_000) }],
      totalCost: 3,
      totalTokens: 1_000_000,
      sessionCount: 1,
    };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("Sonnet 4.6")).toBeInTheDocument();
    expect(screen.getByText("1.0M · $3.00")).toBeInTheDocument();
  });

  it("renders an em dash for cost when the model has no known pricing", () => {
    const day: DayTrend = {
      date: "2026-05-30",
      models: [{ model: "mystery-model", totals: totals(1_000_000) }],
      totalCost: 0,
      totalTokens: 1_000_000,
      sessionCount: 1,
    };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("1.0M · —")).toBeInTheDocument();
  });

  it("lists multiple models, each on its own row", () => {
    const day: DayTrend = {
      date: "2026-05-30",
      models: [
        { model: "claude-opus-4-8", totals: totals(1_000_000) },
        { model: "claude-haiku-4-5-20251001", totals: totals(2_000_000) },
      ],
      totalCost: 17,
      totalTokens: 3_000_000,
      sessionCount: 2,
    };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("Opus 4.8")).toBeInTheDocument();
    expect(screen.getByText("Haiku 4.5")).toBeInTheDocument();
  });

  it("uses singular 'session' for a count of one", () => {
    const day: DayTrend = { date: "2026-05-30", models: [], totalCost: 0, totalTokens: 0, sessionCount: 1 };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("1 session")).toBeInTheDocument();
  });

  it("uses plural 'sessions' for a count other than one", () => {
    const day: DayTrend = { date: "2026-05-30", models: [], totalCost: 0, totalTokens: 0, sessionCount: 3 };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("3 sessions")).toBeInTheDocument();
  });

  it("uses plural 'sessions' for a count of zero", () => {
    const day: DayTrend = { date: "2026-05-30", models: [], totalCost: 0, totalTokens: 0, sessionCount: 0 };
    render(<UsageTrendTooltip day={day} />);
    expect(screen.getByText("0 sessions")).toBeInTheDocument();
  });
});
