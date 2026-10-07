import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { SessionStatsChip } from "./SessionStatsChip";
import type { SessionStats } from "@/lib/sessionStats";

function makeStats(overrides?: Partial<SessionStats>): SessionStats {
  return {
    startedAt: null,
    lastPromptAt: null,
    lastTurnDurationMs: 65_000,
    lastTurnEndedAt: null,
    latestModel: "claude-sonnet-5",
    latestContextTokens: 50_000,
    days: [
      {
        date: "2026-10-01",
        model: "claude-sonnet-5",
        totals: { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 },
        sessionIds: [],
      },
    ],
    ...overrides,
  };
}

describe("SessionStatsChip", () => {
  it("shows context fill and cost compactly", () => {
    render(<SessionStatsChip stats={makeStats()} working={false} />);
    expect(screen.getByText("ctx 25% · $3.00")).toHaveAttribute("data-tone", "neutral");
  });

  it("exposes the full breakdown to screen readers", () => {
    render(<SessionStatsChip stats={makeStats()} working={false} />);
    expect(screen.getByText(/Tokens: 1\.0M, Est\. cost: \$3\.00, Last turn: 1m 05s/)).toHaveClass("sr-only");
  });

  it("turns amber as the context window fills", () => {
    render(<SessionStatsChip stats={makeStats({ latestContextTokens: 170_000 })} working={false} />);
    expect(screen.getByText("ctx 85% · $3.00")).toHaveAttribute("data-tone", "warning");
  });

  it("falls back to cost alone when the context is unknown", () => {
    render(<SessionStatsChip stats={makeStats({ latestContextTokens: null })} working={false} />);
    expect(screen.getByText("$3.00")).toHaveAttribute("data-tone", "neutral");
  });

  it("forwards its responsive visibility classes", () => {
    const { container } = render(<SessionStatsChip stats={makeStats()} working={false} className="hidden @md:inline-flex" />);
    expect(container.querySelector('[data-badge="session-stats"]')).toHaveClass("hidden", "@md:inline-flex");
  });
});
