import { describe, it, expect, vi } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { UsageWarningBadge } from "./UsageWarningBadge";
import type { UsageIndicator } from "@/lib/useUsageWarning";

const heuristicOf = (
  percentOfPeak: number,
  level: UsageIndicator["level"] = "approaching",
  machine = "local",
): UsageIndicator => ({
  source: "heuristic",
  level: level as Exclude<UsageIndicator["level"], "recovering">,
  percentOfPeak,
  todayTokens: 90,
  peakTokens: 100,
  machine,
});

const quotaOf = (
  percent: number,
  level: UsageIndicator["level"],
  resetsAt: string | null = null,
  window: "5h" | "7d" = "5h",
  machine = "local",
): UsageIndicator => ({ source: "quota", level, percent, resetsAt, window, machine });

const ok: UsageIndicator = { source: "heuristic", level: "ok", percentOfPeak: 0, todayTokens: 0, peakTokens: 0, machine: "local" };

describe("UsageWarningBadge", () => {
  it("renders a neutral pill at the ok level instead of hiding", () => {
    render(<UsageWarningBadge indicator={ok} />);
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("0%");
    expect(button.firstElementChild).toHaveClass("text-subtle-foreground");
    expect(button.firstElementChild).not.toHaveClass("text-signal-amber");
    expect(button.firstElementChild).not.toHaveClass("text-destructive");
  });

  it("omits the warning glyph at the ok level", () => {
    render(<UsageWarningBadge indicator={ok} />);
    expect(screen.queryByText("⚠")).not.toBeInTheDocument();
  });

  it("names the machine the quota belongs to in the tooltip title", () => {
    render(<UsageWarningBadge indicator={quotaOf(62, "ok", null, "5h", "chiliz")} />);
    expect(screen.getByRole("button")).toHaveAccessibleName(/chiliz — 62% of/);
  });

  it("names the local machine when no remote host is set", () => {
    render(<UsageWarningBadge indicator={heuristicOf(50, "ok")} />);
    expect(screen.getByRole("button")).toHaveAccessibleName(/local — 50%/);
  });

  it("renders a visible percentage pill for an approaching heuristic warning", () => {
    render(<UsageWarningBadge indicator={heuristicOf(87.6)} />);
    expect(screen.getByRole("button")).toHaveTextContent("88%");
    expect(screen.getByRole("button")).toHaveAccessibleName(/88% of your recent peak day/i);
  });

  it("renders quota-sourced wording with a relative reset time, distinct from the heuristic copy", () => {
    render(<UsageWarningBadge indicator={quotaOf(91.2, "approaching", new Date(Date.now() + 90 * 60_000).toISOString())} />);
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("91%");
    expect(button).toHaveTextContent(/resets in 1h 30m/);
    expect(button).not.toHaveTextContent(/recent peak day/i);
  });

  it("shows a countdown instead of a reset date/time while recovering", () => {
    const future = new Date(Date.now() + 90 * 60_000).toISOString();
    render(<UsageWarningBadge indicator={quotaOf(97, "recovering", future)} />);
    expect(screen.getByRole("button")).toHaveTextContent("1h 30m");
  });

  it("applies amber styling at the approaching level", () => {
    render(<UsageWarningBadge indicator={heuristicOf(75, "approaching")} />);
    expect(screen.getByRole("button").firstElementChild).toHaveClass("text-signal-amber");
  });

  it("applies destructive styling at the exhausted level", () => {
    render(<UsageWarningBadge indicator={quotaOf(96, "exhausted")} />);
    expect(screen.getByRole("button").firstElementChild).toHaveClass("text-destructive");
  });

  it("applies destructive styling at the recovering level", () => {
    render(<UsageWarningBadge indicator={quotaOf(96, "recovering", new Date(Date.now() + 60_000).toISOString())} />);
    expect(screen.getByRole("button").firstElementChild).toHaveClass("text-destructive");
  });

  it("calls onClick when clicked", () => {
    const onClick = vi.fn();
    render(<UsageWarningBadge indicator={heuristicOf(87.6)} onClick={onClick} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is a real button, reachable and activatable from the keyboard by default", () => {
    render(<UsageWarningBadge indicator={heuristicOf(87.6)} />);
    const button = screen.getByRole("button");
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
  });
});
