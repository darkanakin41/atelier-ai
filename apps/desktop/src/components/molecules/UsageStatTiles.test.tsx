import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageStatTiles } from "./UsageStatTiles";

const BASE = {
  plan: "apiCredits" as const,
  spend: { current: 12.4, previous: 8, pctChange: 62 },
  tokens: { current: 4_200_000, previous: 3_000_000, pctChange: 40 },
  cacheHitRatePct: 71,
  quota: { percent: 87, windowLabel: "5h window", resetsText: "18:40" },
  activeSessions: 3,
  workingSessions: 2,
  blockedSessions: 1,
};

describe("UsageStatTiles", () => {
  it("renders spend, tokens, quota, and session tiles", () => {
    render(<UsageStatTiles {...BASE} />);
    expect(screen.getByText("$12.40")).toBeInTheDocument();
    expect(screen.getByText("4.2M")).toBeInTheDocument();
    expect(screen.getByText("87%")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("shows an up arrow in flame for a positive spend change", () => {
    render(<UsageStatTiles {...BASE} spend={{ ...BASE.spend, pctChange: 62 }} />);
    const line = screen.getByText(/62% vs previous period/);
    expect(line.textContent).toContain("▲");
    expect(line).toHaveStyle({ color: "var(--flame)" });
  });

  it("shows a down arrow in pulse for a negative spend change", () => {
    render(<UsageStatTiles {...BASE} spend={{ ...BASE.spend, pctChange: -30 }} />);
    const line = screen.getByText(/30% vs previous period/);
    expect(line.textContent).toContain("▼");
    expect(line).toHaveStyle({ color: "var(--pulse)" });
  });

  it("omits the spend comparison line when there is no baseline", () => {
    render(<UsageStatTiles {...BASE} spend={{ ...BASE.spend, pctChange: null }} tokens={{ ...BASE.tokens, pctChange: null }} />);
    expect(screen.queryByText(/vs previous period/)).not.toBeInTheDocument();
  });

  it("shows a tokens delta and the cache hit rate", () => {
    render(<UsageStatTiles {...BASE} />);
    expect(screen.getByText(/40% vs previous period/)).toBeInTheDocument();
    expect(screen.getByText("71% cache hits")).toBeInTheDocument();
  });

  it("shows the quota window and reset text", () => {
    render(<UsageStatTiles {...BASE} />);
    expect(screen.getByText("5h window · resets 18:40")).toBeInTheDocument();
  });

  it("omits the reset suffix when the quota window has no reset time", () => {
    render(<UsageStatTiles {...BASE} quota={{ percent: 87, windowLabel: "5h window", resetsText: null }} />);
    expect(screen.getByText("5h window")).toBeInTheDocument();
    expect(screen.queryByText(/resets/)).not.toBeInTheDocument();
  });

  it("falls back to a dash and no-data message when there is no quota", () => {
    render(<UsageStatTiles {...BASE} quota={null} />);
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByText("No quota data")).toBeInTheDocument();
  });

  it("shows the working/blocked session breakdown", () => {
    render(<UsageStatTiles {...BASE} />);
    expect(screen.getByText("2 working · 1 needs you")).toBeInTheDocument();
  });

  it("marks every aggregate partial when a machine failed", () => {
    render(<UsageStatTiles {...BASE} partialLabels={["vps"]} />);
    expect(screen.getAllByText("Partial · excludes vps")).toHaveLength(4);
  });

  it("labels the spend tile 'Spend' on apiCredits", () => {
    render(<UsageStatTiles {...BASE} plan="apiCredits" />);
    expect(screen.getByText("Spend")).toBeInTheDocument();
  });

  it("relabels the spend tile 'Equivalent API value' and leads with quota on subscription", () => {
    render(<UsageStatTiles {...BASE} plan="subscription" />);
    expect(screen.getByText("Equivalent API value")).toBeInTheDocument();
    expect(screen.queryByText("Spend")).not.toBeInTheDocument();
    const labels = screen.getAllByText(/Quota|Equivalent API value|Tokens|Active sessions/);
    expect(labels[0]).toHaveTextContent("Quota");
  });
});
