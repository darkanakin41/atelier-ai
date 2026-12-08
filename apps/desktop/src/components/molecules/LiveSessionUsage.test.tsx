import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { LiveSessionUsage } from "./LiveSessionUsage";

describe("LiveSessionUsage", () => {
  it("shows the cost, the share of the 5-hour window and a meter", () => {
    render(<LiveSessionUsage usage={{ kind: "known", cost: "$1.88", tokens: "96.0K", contextPct: 38, windowPct: 41.4 }} />);
    expect(screen.getByText("$1.88")).toBeInTheDocument();
    expect(screen.getByText("5h 41%")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "41");
    expect(
      screen.getByRole("group", { name: "96.0K tokens · est. $1.88 · context 38% · 41% of the 5-hour window used" }),
    ).toBeInTheDocument();
  });

  it("shows only the cost when the login has no 5-hour window", () => {
    render(<LiveSessionUsage usage={{ kind: "known", cost: "$0.31", tokens: "22.0K", contextPct: null, windowPct: null }} />);
    expect(screen.getByText("$0.31")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "22.0K tokens · est. $0.31 · no 5-hour window data" })).toBeInTheDocument();
  });

  it("says n/a with the reason for an agent without transcripts", async () => {
    render(<LiveSessionUsage usage={{ kind: "unsupported", agentLabel: "OpenCode" }} />);
    const target = screen.getByText("n/a");
    target.focus();
    expect(await screen.findAllByText("Usage is only read from Claude Code transcripts, not OpenCode.")).not.toHaveLength(0);
  });

  it("shows a placeholder while the transcript is read", () => {
    render(<LiveSessionUsage usage={{ kind: "pending" }} />);
    expect(screen.getByText("…")).toBeInTheDocument();
  });
});
