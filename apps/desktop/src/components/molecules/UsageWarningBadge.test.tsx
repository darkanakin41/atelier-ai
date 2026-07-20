import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageWarningBadge } from "./UsageWarningBadge";
import type { UsageWarning } from "@/lib/usage";

const warningOf = (percentOfPeak: number): UsageWarning => ({
  level: "warning",
  percentOfPeak,
  todayTokens: 90,
  peakTokens: 100,
});

const none: UsageWarning = { level: "none", percentOfPeak: 0, todayTokens: 0, peakTokens: 0 };

describe("UsageWarningBadge", () => {
  it("renders nothing when there is no warning", () => {
    const { container } = render(<UsageWarningBadge warning={none} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders a status badge with the rounded percentage when warning", () => {
    render(<UsageWarningBadge warning={warningOf(87.6)} />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("title", expect.stringContaining("88%"));
    expect(screen.getByText(/88% of your recent peak day/i)).toBeInTheDocument();
  });
});
