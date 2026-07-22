import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Settings } from "lucide-react";

import { CommandPaletteActionItem } from "./CommandPaletteActionItem";

type ActionItem = {
  kind: "action";
  id: string;
  label: string;
  hint: string;
  icon: typeof Settings;
  onSelect: () => void;
};

function makeItem(overrides: Partial<ActionItem> = {}): ActionItem {
  return {
    kind: "action",
    id: "settings",
    label: "Open Settings",
    hint: "",
    icon: Settings,
    onSelect: vi.fn(),
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  item: makeItem(),
  isActive: false,
  query: "",
  onHover: vi.fn(),
};

describe("CommandPaletteActionItem", () => {
  it("shows the label and hint", () => {
    render(<CommandPaletteActionItem {...DEFAULT_PROPS} item={makeItem({ label: "New workspace", hint: "Ctrl+Shift+N" })} />);
    expect(screen.getByText("New workspace")).toBeInTheDocument();
    expect(screen.getByText("Ctrl+Shift+N")).toBeInTheDocument();
  });

  it("renders the item's icon", () => {
    const { container } = render(<CommandPaletteActionItem {...DEFAULT_PROPS} item={makeItem({ icon: Settings })} />);
    expect(container.querySelector(".lucide-settings")).toBeInTheDocument();
  });

  it("clicking calls the item's onSelect", () => {
    const onSelect = vi.fn();
    render(<CommandPaletteActionItem {...DEFAULT_PROPS} item={makeItem({ onSelect })} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("hovering calls onHover", () => {
    const onHover = vi.fn();
    render(<CommandPaletteActionItem {...DEFAULT_PROPS} onHover={onHover} />);
    fireEvent.mouseEnter(screen.getByRole("button"));
    expect(onHover).toHaveBeenCalledTimes(1);
  });

  it("highlights the matched substring of the label when a query is given", () => {
    render(<CommandPaletteActionItem {...DEFAULT_PROPS} item={makeItem({ label: "Open Settings" })} query="settings" />);
    const highlighted = screen.getByText("Settings");
    expect(highlighted.tagName).toBe("SPAN");
    expect(highlighted).toHaveStyle({ color: "var(--primary)" });
  });
});
