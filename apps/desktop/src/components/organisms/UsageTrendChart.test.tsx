import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { UsageTrendChart } from "./UsageTrendChart";
import type { DayTrend } from "@/lib/usage";

const totals = (input: number) => ({ inputTokens: input, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, messages: 1 });

function makeDays(n: number): DayTrend[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `2026-05-${String(i + 1).padStart(2, "0")}`,
    models: i === n - 1 ? [{ model: "claude-sonnet-4-6", totals: totals(1_000_000) }] : [],
    totalCost: i === n - 1 ? 3 : 0,
    totalTokens: i === n - 1 ? 1_000_000 : 0,
    sessionCount: i === n - 1 ? 1 : 0,
  }));
}

describe("UsageTrendChart", () => {
  it("renders one bar group per day", () => {
    const days = makeDays(5);
    render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    for (const d of days) {
      expect(screen.getByTestId(`trend-bar-${d.date}`)).toBeInTheDocument();
    }
  });

  it("shows a tooltip with the day's date on hover", () => {
    const days = makeDays(5);
    render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    fireEvent.mouseEnter(screen.getByTestId(`trend-bar-${days[4].date}`));
    expect(screen.getByText(days[4].date)).toBeInTheDocument();
  });

  it("hides the tooltip on mouse leave", () => {
    const days = makeDays(5);
    render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    const bar = screen.getByTestId(`trend-bar-${days[4].date}`);
    fireEvent.mouseEnter(bar);
    fireEvent.mouseLeave(bar);
    expect(screen.queryByText(days[4].date)).not.toBeInTheDocument();
  });

  it("exposes the chart data as a table and in the image label", () => {
    const days = makeDays(5);
    render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveTextContent("Daily cost trend by date");
    const lastDay = new Date("2026-05-05T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(lastDay);
  });

  it("switches metric via the segmented control", () => {
    const onMetricChange = vi.fn();
    render(<UsageTrendChart days={makeDays(5)} metric="cost" onMetricChange={onMetricChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Tokens" }));
    expect(onMetricChange).toHaveBeenCalledWith("tokens");
  });

  it("renders bars against the tokens metric without throwing", () => {
    const days = makeDays(5);
    render(<UsageTrendChart days={days} metric="tokens" onMetricChange={vi.fn()} />);
    for (const d of days) {
      expect(screen.getByTestId(`trend-bar-${d.date}`)).toBeInTheDocument();
    }
  });

  it("renders a weekly x-axis label for the first day of each 7-day span", () => {
    const days = makeDays(10);
    const labelFor = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    expect(screen.getByText(labelFor(days[0].date))).toBeInTheDocument();
    expect(screen.getByText(labelFor(days[7].date))).toBeInTheDocument();
    expect(screen.queryByText(labelFor(days[1].date))).not.toBeInTheDocument();
  });

  it("renders nothing but the axes for an empty days array", () => {
    render(<UsageTrendChart days={[]} metric="cost" onMetricChange={vi.fn()} />);
    expect(screen.getByRole("img", { name: /daily usage trend/i })).toBeInTheDocument();
  });

  it("renders a y-axis with readable ticks", () => {
    render(<UsageTrendChart days={makeDays(5)} metric="cost" onMetricChange={vi.fn()} />);
    const axis = screen.getByTestId("trend-y-axis");
    expect(axis.children).toHaveLength(4);
    expect([...axis.children].map((tick) => tick.textContent)).toEqual(["$0", "$1", "$2", "$3"]);
  });

  it("shortens large amounts on the y-axis", () => {
    const days = makeDays(5).map((d) => ({ ...d, totalCost: 7000, totalTokens: 700_000_000 }));
    const labels = () => [...screen.getByTestId("trend-y-axis").children].map((tick) => tick.textContent);
    const { rerender } = render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    expect(labels()).toEqual(["$0", "$2.5K", "$5K", "$7.5K"]);
    rerender(<UsageTrendChart days={days} metric="tokens" onMetricChange={vi.fn()} />);
    expect(labels()).toEqual(["0", "250M", "500M", "750M"]);
  });

  it("renders a persistent legend naming each series", () => {
    render(<UsageTrendChart days={makeDays(5)} metric="cost" onMetricChange={vi.fn()} />);
    expect(screen.getByTestId("trend-legend")).toHaveTextContent("Sonnet 4.6");
    expect(screen.getByTestId("trend-legend")).toHaveTextContent("Mean");
  });

  it("shows the selected day's value and follows the hovered bar", () => {
    const days = makeDays(5);
    render(<UsageTrendChart days={days} metric="cost" onMetricChange={vi.fn()} />);
    expect(screen.getByTestId("trend-selected-value")).toHaveTextContent("$3.00");

    fireEvent.mouseEnter(screen.getByTestId(`trend-bar-${days[0].date}`));
    expect(screen.getByTestId("trend-selected-value")).toHaveTextContent("$0.00");
  });
});
