import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import { CommandPaletteGhostItem } from "./CommandPaletteGhostItem";

type GhostItem = {
  kind: "ghost";
  id: string;
  name: string;
  folder: string;
  remoteHost?: string;
  agentId: string;
};

function makeItem(overrides: Partial<GhostItem> = {}): GhostItem {
  return {
    kind: "ghost",
    id: "ghost-1",
    name: "Old Project",
    folder: "/home/user/old",
    agentId: "claude",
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

describe("CommandPaletteGhostItem", () => {
  it("shows the name and folder", () => {
    render(<CommandPaletteGhostItem {...DEFAULT_PROPS} item={makeItem({ name: "Old Project", folder: "/old" })} />);
    expect(screen.getByText("Old Project")).toBeInTheDocument();
    expect(screen.getByText("/old")).toBeInTheDocument();
  });

  it("clicking calls onActivate", () => {
    const onActivate = vi.fn();
    render(<CommandPaletteGhostItem {...DEFAULT_PROPS} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("hovering calls onHover", () => {
    const onHover = vi.fn();
    render(<CommandPaletteGhostItem {...DEFAULT_PROPS} onHover={onHover} />);
    fireEvent.mouseEnter(screen.getByRole("button"));
    expect(onHover).toHaveBeenCalledTimes(1);
  });

  it("highlights the matched characters of the name when matchIndices are given", () => {
    render(<CommandPaletteGhostItem {...DEFAULT_PROPS} item={makeItem({ name: "Old Project" })} matchIndices={[0, 1, 2]} />);
    const highlighted = screen.getByText("Old");
    expect(highlighted.tagName).toBe("SPAN");
    expect(highlighted).toHaveStyle({ color: "var(--primary)" });
  });

  it("sets the full name and folder as title attributes for hover-inspection when truncated", () => {
    render(<CommandPaletteGhostItem {...DEFAULT_PROPS} item={makeItem({ name: "Old Project", folder: "/home/user/old" })} />);
    expect(screen.getByText("Old Project")).toHaveAttribute("title", "Old Project");
    expect(screen.getByText("/home/user/old")).toHaveAttribute("title", "/home/user/old");
  });
});
