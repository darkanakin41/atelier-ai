import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StatusBar } from "./StatusBar";
import { renderWithTooltip } from "@/test/renderWithProviders";
import type { SessionStats } from "@/lib/sessionStats";

const stats: SessionStats = {
  startedAt: null,
  lastPromptAt: null,
  lastTurnDurationMs: 5_000,
  lastTurnEndedAt: null,
  latestModel: "claude-sonnet-5",
  latestContextTokens: 190_000,
  days: [],
};

describe("StatusBar", () => {
  it("shows the version, which opens the changelog", () => {
    const onOpenChangelog = vi.fn();
    render(<StatusBar sessionCount={0} version="2.43.3" onOpenChangelog={onOpenChangelog} />);
    fireEvent.click(screen.getByRole("button", { name: "v2.43.3" }));
    expect(onOpenChangelog).toHaveBeenCalled();
  });

  it("shows no version when none is known", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders '0 sessions' correctly", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.getByText("0 sessions")).toBeDefined();
  });

  it("renders '1 session' in the singular", () => {
    render(<StatusBar sessionCount={1} />);
    expect(screen.getByText("1 session")).toBeDefined();
  });

  it("renders '3 sessions' in the plural", () => {
    render(<StatusBar sessionCount={3} />);
    expect(screen.getByText("3 sessions")).toBeDefined();
  });

  it("renders model name when provided", () => {
    render(<StatusBar sessionCount={0} activeModel="claude-opus-4" />);
    expect(screen.getByText("model: claude-opus-4")).toBeDefined();
  });

  it("omits model section when not provided", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByText(/model:/)).toBeNull();
  });

  it("renders a long model name in full, relying on CSS truncation rather than cutting the string", () => {
    const longModel = "claude-opus-4-with-a-very-long-identifier-that-exceeds-24-chars";
    render(<StatusBar sessionCount={0} activeModel={longModel} />);
    expect(screen.getByText(`model: ${longModel}`)).toBeDefined();
  });

  it("sets the full model label as the title attribute when a model is active", () => {
    render(<StatusBar sessionCount={0} activeModel="claude-opus-4" />);
    expect(screen.getByText("model: claude-opus-4")).toHaveAttribute("title", "model: claude-opus-4");
  });

  it("omits the title attribute on the model span when no model is active", () => {
    const { container } = render(<StatusBar sessionCount={0} />);
    const modelSpan = container.querySelector(".text-center");
    expect(modelSpan).not.toHaveAttribute("title");
  });

  it("renders the active identity chip when provided", () => {
    render(<StatusBar sessionCount={0} activeIdentity="Work@local" />);
    expect(screen.getByText("Work@local")).toBeDefined();
  });

  it("omits the identity chip when not provided", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it("is not aria-hidden and has no invisible class by default", () => {
    render(<StatusBar sessionCount={0} />);
    const root = screen.getByText("0 sessions").parentElement!;
    expect(root).toHaveAttribute("aria-hidden", "false");
    expect(root).not.toHaveClass("invisible");
  });

  it("is visually and semantically hidden without unmounting when hidden is true", () => {
    render(<StatusBar sessionCount={0} hidden />);
    const root = screen.getByText("0 sessions").parentElement!;
    expect(root).toHaveAttribute("aria-hidden", "true");
    expect(root).toHaveClass("invisible");
  });

  it("shows the focused session's stats with the full breakdown as a title", () => {
    render(<StatusBar sessionCount={1} sessionStats={stats} />);
    const el = screen.getByTestId("status-bar-session-stats");
    expect(el).toHaveTextContent("ctx 95% · 0 tok · $0.00 · last turn 5s");
    expect(el).toHaveAttribute("data-tone", "danger");
    expect(el.getAttribute("title")).toContain("Last turn: 5s");
  });

  it("omits session stats, and runs no clock, when there are none", () => {
    vi.useFakeTimers();
    try {
      render(<StatusBar sessionCount={1} sessionStats={null} />);
      expect(screen.queryByTestId("status-bar-session-stats")).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("StatusBar context", () => {
  it("shows the active workspace, dirty summary, cwd and blocked count", () => {
    const onOpenChanges = vi.fn();
    const onOpenAttention = vi.fn();
    render(
      <StatusBar
        sessionCount={2}
        workspaceName="atelier-ai"
        changes={{ files: 3, added: 10, removed: 2 }}
        onOpenChanges={onOpenChanges}
        cwd="/repo/atelier"
        blockedCount={1}
        onOpenAttention={onOpenAttention}
      />,
    );
    expect(screen.getByText("atelier-ai")).toBeInTheDocument();
    expect(screen.getByText("3 changes")).toBeInTheDocument();
    expect(screen.getByText("+10")).toBeInTheDocument();
    expect(screen.getByText("−2")).toBeInTheDocument();
    expect(screen.getByText("/repo/atelier")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "1 blocked" })).toBeInTheDocument();

    vi.mocked(onOpenChanges).mockClear();
    screen.getByText("3 changes").closest("button")!.click();
    expect(onOpenChanges).toHaveBeenCalledTimes(1);
    screen.getByRole("button", { name: "1 blocked" }).click();
    expect(onOpenAttention).toHaveBeenCalledTimes(1);
  });

  it("says when some added lines were not counted", () => {
    render(<StatusBar sessionCount={0} changes={{ files: 1, added: 4000, removed: 0, atLeast: true }} />);
    expect(screen.getByText("+4000 or more")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /1 change/ })).toHaveAttribute("title", "1 change · +4000 or more −0");
  });

  it("renders the quota badge when a usage indicator is provided", () => {
    renderWithTooltip(
      <StatusBar
        sessionCount={0}
        usageWarning={{ source: "heuristic", level: "ok", percentOfPeak: 25, todayTokens: 25, peakTokens: 100, machine: "local" }}
        onOpenUsage={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /25%/ })).toBeInTheDocument();
  });

  it("omits the dirty and blocked affordances when there is nothing to show", () => {
    render(<StatusBar sessionCount={0} />);
    expect(screen.queryByText(/changes?$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /blocked/ })).not.toBeInTheDocument();
  });
});
