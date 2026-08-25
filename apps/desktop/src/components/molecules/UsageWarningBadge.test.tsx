import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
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
    expect(screen.getByRole("button")).toHaveAccessibleName(/88% of your recent peak day/i);
    expect(screen.getByText(/88% of your recent peak day/i)).toBeInTheDocument();
  });

  it("renders quota-sourced wording, distinct from the heuristic copy", () => {
    render(<UsageWarningBadge indicator={quotaWarningOf(91.2)} />);
    expect(screen.getByText(/91%/)).toBeInTheDocument();
    expect(screen.getByText(/rate-limit window/i)).toBeInTheDocument();
    expect(screen.queryByText(/recent peak day/i)).not.toBeInTheDocument();
  });

  it("includes the reset time in the tooltip when the endpoint provides one", () => {
    render(<UsageWarningBadge indicator={quotaWarningOf(91.2, "2026-07-23T18:00:00Z")} />);
    expect(screen.getByText(/resets/)).toBeInTheDocument();
  });

  it("calls onClick when clicked", () => {
    const onClick = vi.fn();
    render(<UsageWarningBadge indicator={heuristicWarningOf(87.6)} onClick={onClick} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is a real button, reachable and activatable from the keyboard by default", () => {
    render(<UsageWarningBadge indicator={heuristicWarningOf(87.6)} />);
    const button = screen.getByRole("button");
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
  });
});
