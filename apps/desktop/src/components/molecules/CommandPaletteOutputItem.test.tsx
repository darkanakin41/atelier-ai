import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CommandPaletteOutputItem } from "./CommandPaletteOutputItem";

type OutputItem = {
  kind: "output";
  id: string;
  sessionId: string;
  workspaceId: string;
  workspaceName: string;
  snippet: string;
};

function makeItem(overrides: Partial<OutputItem> = {}): OutputItem {
  return {
    kind: "output",
    id: "ws-1:sess-1",
    sessionId: "sess-1",
    workspaceId: "ws-1",
    workspaceName: "My Project",
    snippet: "...matched output text...",
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  item: makeItem(),
  isActive: false,
  query: "",
  onActivate: vi.fn(),
  onHover: vi.fn(),
};

describe("CommandPaletteOutputItem", () => {
  it("shows the workspace name", () => {
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} item={makeItem({ workspaceName: "My Project" })} />);
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("shows the snippet as plain text", () => {
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} item={makeItem({ snippet: "...matched output text..." })} />);
    expect(screen.getByText("...matched output text...")).toBeInTheDocument();
  });

  it("clicking calls onActivate", () => {
    const onActivate = vi.fn();
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("hovering calls onHover", () => {
    const onHover = vi.fn();
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} onHover={onHover} />);
    fireEvent.mouseEnter(screen.getByRole("button"));
    expect(onHover).toHaveBeenCalledTimes(1);
  });

  it("highlights the matched substring of the snippet when a query is given", () => {
    render(<CommandPaletteOutputItem {...DEFAULT_PROPS} item={makeItem({ snippet: "matched output text" })} query="output" />);
    const highlighted = screen.getByText("output");
    expect(highlighted.tagName).toBe("SPAN");
    expect(highlighted).toHaveStyle({ color: "var(--primary)" });
  });
});
