import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { SessionStrip, type SessionStripItem } from "./SessionStrip";

const ITEMS: SessionStripItem[] = [
  {
    sessionId: "s1",
    label: "impl",
    kind: "agent",
    status: "working",
    agentLabel: "Claude",
    contextPercent: 42,
    cost: "$1.20",
    unread: true,
  },
  {
    sessionId: "s2",
    label: "test",
    kind: "terminal",
    status: "blocked",
    cost: "$0.10",
    flagged: true,
  },
  { sessionId: "s3", label: "logs", kind: "log", status: "idle" },
];

function renderStrip(overrides: Partial<ComponentProps<typeof SessionStrip>> = {}) {
  const props = {
    items: ITEMS,
    activeSessionId: "s1",
    onSelect: vi.fn(),
    ...overrides,
  };
  render(<SessionStrip {...props} />);
  return props;
}

function tab(sessionId: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-session-id="${sessionId}"]`);
  if (!el) throw new Error(`missing tab ${sessionId}`);
  return el;
}

describe("SessionStrip", () => {
  it("renders nothing when there are no sessions", () => {
    const { container } = render(<SessionStrip items={[]} onSelect={vi.fn()} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId("session-strip")).not.toBeInTheDocument();
  });

  it("renders one real button per session", () => {
    renderStrip();
    for (const item of ITEMS) {
      expect(tab(item.sessionId).tagName).toBe("BUTTON");
    }
    expect(screen.getAllByRole("button")).toHaveLength(ITEMS.length);
  });

  it("calls onSelect with the session id when a tab is clicked", () => {
    const props = renderStrip();
    fireEvent.click(tab("s2"));
    expect(props.onSelect).toHaveBeenCalledWith("s2");
  });

  it("marks the active session with aria-pressed and the only tab stop", () => {
    renderStrip();
    expect(tab("s1")).toHaveAttribute("aria-pressed", "true");
    expect(tab("s1")).toHaveAttribute("data-active", "true");
    expect(tab("s1").tabIndex).toBe(0);
    expect(tab("s2")).toHaveAttribute("aria-pressed", "false");
    expect(tab("s2").tabIndex).toBe(-1);
    expect(tab("s3").tabIndex).toBe(-1);
  });

  it("marks the active tab with one neutral selected fill, not an accent underline", () => {
    renderStrip();
    expect(tab("s1")).toHaveClass("bg-surface-2");
    expect(tab("s1")).not.toHaveClass("border-primary");
  });

  it("gives the first tab the tab stop when no session is active", () => {
    renderStrip({ activeSessionId: undefined });
    expect(tab("s1").tabIndex).toBe(0);
    expect(tab("s2").tabIndex).toBe(-1);
  });

  it("gives blocked tabs an amber treatment and a blocked status dot", () => {
    renderStrip();
    expect(tab("s2").className).toContain("text-signal-amber");
    expect(within(tab("s2")).getByRole("img", { name: "blocked" })).toBeInTheDocument();
  });

  it("shows context, cost, agent label, unread and flagged details", () => {
    renderStrip();
    expect(within(tab("s1")).getByText("42%")).toBeInTheDocument();
    expect(within(tab("s1")).getByText("Claude")).toHaveClass("@md:inline");
    expect(tab("s1")).toHaveAccessibleName(/impl.*Claude.*Working/);
    expect(within(tab("s2")).getByText("$0.10")).toBeInTheDocument();
    expect(tab("s2")).toHaveAccessibleName(/flagged/);
    expect(within(tab("s3")).getByText("log")).toBeInTheDocument();
  });

  it("moves focus with ArrowRight/ArrowLeft and wraps", () => {
    renderStrip();
    tab("s1").focus();

    fireEvent.keyDown(tab("s1"), { key: "ArrowRight" });
    expect(tab("s2")).toHaveFocus();

    fireEvent.keyDown(tab("s2"), { key: "ArrowLeft" });
    expect(tab("s1")).toHaveFocus();

    fireEvent.keyDown(tab("s1"), { key: "ArrowLeft" });
    expect(tab("s3")).toHaveFocus();

    fireEvent.keyDown(tab("s3"), { key: "ArrowRight" });
    expect(tab("s1")).toHaveFocus();
  });

  it("jumps to the ends with Home and End", () => {
    renderStrip();
    tab("s2").focus();

    fireEvent.keyDown(tab("s2"), { key: "End" });
    expect(tab("s3")).toHaveFocus();

    fireEvent.keyDown(tab("s3"), { key: "Home" });
    expect(tab("s1")).toHaveFocus();
  });

  it("leaves other keys and modified arrow keys alone", () => {
    renderStrip();
    tab("s1").focus();

    fireEvent.keyDown(tab("s1"), { key: "ArrowRight", ctrlKey: true });
    expect(tab("s1")).toHaveFocus();

    fireEvent.keyDown(tab("s1"), { key: "Enter" });
    expect(tab("s1")).toHaveFocus();
  });

  it("does not select a session just by moving focus", () => {
    const props = renderStrip();
    fireEvent.keyDown(tab("s1"), { key: "ArrowRight" });
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it("renders the new-agent, new-terminal and fullscreen actions", () => {
    const onNewAgent = vi.fn();
    const onNewTerminal = vi.fn();
    const onToggleFullscreen = vi.fn();
    renderStrip({ onNewAgent, defaultAgentId: "claude", onNewTerminal, onToggleFullscreen });

    fireEvent.click(screen.getByRole("button", { name: "New Claude Code session" }));
    fireEvent.click(screen.getByRole("button", { name: "New terminal" }));
    fireEvent.click(screen.getByRole("button", { name: "Toggle fullscreen" }));

    expect(onNewAgent).toHaveBeenCalledWith("claude");
    expect(onNewTerminal).toHaveBeenCalledTimes(1);
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
  });

  it("omits the new-session actions when their handlers are absent", () => {
    renderStrip();
    expect(screen.queryByRole("button", { name: /^New .* session$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New terminal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Toggle fullscreen" })).not.toBeInTheDocument();
  });

  it("shows a need-you button only when sessions need attention", () => {
    const onOpenQueue = vi.fn();
    const { unmount } = render(
      <SessionStrip items={ITEMS} onSelect={vi.fn()} attentionCount={2} onOpenQueue={onOpenQueue} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "2 need you" }));
    expect(onOpenQueue).toHaveBeenCalledTimes(1);
    unmount();

    render(<SessionStrip items={ITEMS} onSelect={vi.fn()} attentionCount={0} onOpenQueue={onOpenQueue} />);
    expect(screen.queryByTestId("session-strip-attention")).not.toBeInTheDocument();
  });

  it("exposes the strip as a labelled toolbar", () => {
    renderStrip();
    expect(screen.getByRole("toolbar", { name: "Sessions" })).toBeInTheDocument();
  });
});
