import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageWarningBadge } from "./UsageWarningBadge";
import type { UsageIndicator } from "@/lib/useUsageWarning";

const heuristicWarningOf = (percentOfPeak: number): UsageIndicator => ({
  source: "heuristic",
  level: "warning",
  percentOfPeak,
  todayTokens: 90,
  peakTokens: 100,
});

const quotaWarningOf = (percent: number, resetsAt: string | null = null): UsageIndicator => ({
  source: "quota",
  level: "warning",
  percent,
  resetsAt,
});

const none: UsageIndicator = { source: "heuristic", level: "none", percentOfPeak: 0, todayTokens: 0, peakTokens: 0 };

describe("UsageWarningBadge", () => {
  it("renders nothing when there is no warning", () => {
    const { container } = render(<UsageWarningBadge indicator={none} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a status badge with the rounded percentage for a heuristic warning", () => {
    render(<UsageWarningBadge indicator={heuristicWarningOf(87.6)} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("title", expect.stringContaining("88%"));
    expect(screen.getByText(/88% of your recent peak day/i)).toBeInTheDocument();
  });

  it("renders quota-sourced wording, distinct from the heuristic copy", () => {
    render(<UsageWarningBadge indicator={quotaWarningOf(91.2)} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("title", expect.stringContaining("91%"));
    expect(status).toHaveAttribute("title", expect.stringContaining("rate-limit window"));
    expect(status.getAttribute("title")).not.toMatch(/recent peak day/i);
  });

  it("includes the reset time in the tooltip when the endpoint provides one", () => {
    render(<UsageWarningBadge indicator={quotaWarningOf(91.2, "2026-07-23T18:00:00Z")} />);
    expect(screen.getByRole("status")).toHaveAttribute("title", expect.stringContaining("resets"));
  });
});
