import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CommandPaletteMruItem, type MruItem } from "./CommandPaletteMruItem";

function makeItem(overrides: Partial<MruItem> = {}): MruItem {
  return {
    kind: "mru",
    id: "ws-1:sess-1",
    workspaceId: "ws-1",
    sessionId: "sess-1",
    workspaceName: "My Project",
    sessionKind: "agent",
    status: "idle",
    timestamp: Date.now(),
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  item: makeItem(),
  isActive: false,
  matchIndices: [] as number[],
  onActivate: vi.fn(),
  onHover: vi.fn(),
};

describe("CommandPaletteMruItem", () => {
  it("shows the session name when set", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ sessionName: "Fix the bug" })} />);
    expect(screen.getByText("Fix the bug")).toBeInTheDocument();
  });

  it("falls back to the session kind label when no name is set", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ sessionKind: "terminal", sessionName: undefined })} />);
    expect(screen.getByText("Terminal")).toBeInTheDocument();
  });

  it("shows the workspace name", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ workspaceName: "Other Project" })} />);
    expect(screen.getByText("Other Project")).toBeInTheDocument();
  });

  it("shows a relative time", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ timestamp: Date.now() })} />);
    expect(screen.getByText("just now")).toBeInTheDocument();
  });

  it("shows no time for a session that was never focused", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ sessionName: "New", timestamp: undefined })} />);
    expect(screen.getByRole("button")).toHaveTextContent(/^NewMy Project$/);
  });

  it("tells a clean exit from a failed one", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ status: "exited", exitCode: 0 })} />);
    expect(screen.getByRole("img", { name: "exited" })).toHaveAttribute("data-clean-exit", "true");
  });

  it("clicking calls onActivate", () => {
    const onActivate = vi.fn();
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("hovering calls onHover", () => {
    const onHover = vi.fn();
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} onHover={onHover} />);
    fireEvent.mouseEnter(screen.getByRole("button"));
    expect(onHover).toHaveBeenCalledTimes(1);
  });

  it("applies active styling when isActive is true", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} isActive item={makeItem({ sessionName: "Active row" })} />);
    expect(screen.getByText("Active row")).toHaveStyle({ color: "var(--primary)" });
  });

  it("shows a status dot reflecting the session's live status", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ status: "blocked" })} />);
    expect(screen.getByRole("img", { name: "Needs you" })).toBeInTheDocument();
  });

  it("sets the full session name (or kind fallback) and workspace name as title attributes", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ sessionName: "Fix the bug", workspaceName: "Other Project" })} />);
    expect(screen.getByText("Fix the bug")).toHaveAttribute("title", "Fix the bug");
    expect(screen.getByText("Other Project")).toHaveAttribute("title", "Other Project");
  });

  it("uses the session kind label as the title when no session name is set", () => {
    render(<CommandPaletteMruItem {...DEFAULT_PROPS} item={makeItem({ sessionKind: "terminal", sessionName: undefined })} />);
    expect(screen.getByText("Terminal")).toHaveAttribute("title", "Terminal");
  });

  it("highlights the matched characters in the session name", () => {
    render(
      <CommandPaletteMruItem
        {...DEFAULT_PROPS}
        item={makeItem({ sessionName: "Fix the bug" })}
        matchIndices={[0, 1, 2]}
      />,
    );
    const highlighted = screen.getByText("Fix");
    expect(highlighted.tagName).toBe("SPAN");
  });
});
