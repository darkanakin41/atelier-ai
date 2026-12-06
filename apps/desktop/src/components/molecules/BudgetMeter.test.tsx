import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BudgetMeter } from "./BudgetMeter";

describe("BudgetMeter", () => {
  it("renders nothing when the budget is zero or negative", () => {
    const zero = render(<BudgetMeter spent={10} budget={0} />);
    expect(zero.container).toBeEmptyDOMElement();
    zero.unmount();

    const negative = render(<BudgetMeter spent={10} budget={-5} />);
    expect(negative.container).toBeEmptyDOMElement();
  });

  it("shows spend, budget and a pace-aware status below 70%", () => {
    render(<BudgetMeter spent={6} budget={10} now={new Date(2026, 11, 10).getTime()} />);
    expect(screen.getByText("Monthly budget")).toBeInTheDocument();
    expect(screen.getByText("$6.00 of $10.00")).toBeInTheDocument();
    expect(screen.getByText("60% used")).toBeInTheDocument();
    expect(screen.getByText(/ahead of pace/)).toBeInTheDocument();
    expect(screen.getByText("Resets on the 1st")).toBeInTheDocument();
    expect(screen.queryByText(/Over by/)).not.toBeInTheDocument();
  });

  it("reports spend that is under the month's linear pace", () => {
    render(<BudgetMeter spent={2} budget={10} now={new Date(2026, 11, 25).getTime()} />);
    expect(screen.getByText("20% used")).toBeInTheDocument();
    expect(screen.getByText(/under pace/)).toBeInTheDocument();
  });

  it("shows an approaching status from 70% up to 100%", () => {
    const { unmount } = render(<BudgetMeter spent={7} budget={10} />);
    expect(screen.getByText("Approaching")).toBeInTheDocument();
    unmount();

    render(<BudgetMeter spent={9.9} budget={10} />);
    expect(screen.getByText("Approaching")).toBeInTheDocument();
  });

  it("shows an over-budget status at 100% and the overspend amount", () => {
    render(<BudgetMeter spent={12.5} budget={10} />);
    expect(screen.getByText("Over budget")).toBeInTheDocument();
    expect(screen.getByText("125%")).toBeInTheDocument();
    expect(screen.getByText("Over by $2.50")).toBeInTheDocument();
  });

  it("exposes the meter as a labelled progressbar clamped to 0–100", () => {
    render(<BudgetMeter spent={12.5} budget={10} />);
    const bar = screen.getByRole("progressbar", { name: "Monthly usage budget" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar.firstElementChild).toHaveStyle({ width: "100%", backgroundColor: "var(--destructive)" });
  });

  it("colors the bar amber while approaching and pulse while on track", () => {
    const { unmount } = render(<BudgetMeter spent={7} budget={10} />);
    expect(screen.getByRole("progressbar").firstElementChild).toHaveStyle({ backgroundColor: "var(--signal-amber)" });
    unmount();

    render(<BudgetMeter spent={2} budget={10} />);
    expect(screen.getByRole("progressbar").firstElementChild).toHaveStyle({ backgroundColor: "var(--pulse)" });
  });
});
