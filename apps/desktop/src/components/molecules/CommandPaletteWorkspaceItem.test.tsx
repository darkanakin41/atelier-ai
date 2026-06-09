import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import { CommandPaletteWorkspaceItem } from "./CommandPaletteWorkspaceItem";

type WorkspaceItem = {
  kind: "workspace";
  id: string;
  type: "workbench" | "board";
  name: string;
  folder: string;
  remoteHost?: string;
  running: boolean;
};

function makeItem(overrides: Partial<WorkspaceItem> = {}): WorkspaceItem {
  return {
    kind: "workspace",
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    running: false,
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  item: makeItem(),
  isActive: false,
  onActivate: vi.fn(),
  onHover: vi.fn(),
};

describe("CommandPaletteWorkspaceItem", () => {
  it("workbench item shows the folder path in the subtitle", () => {
    const item = makeItem({ type: "workbench", folder: "/home/user/project" });
    render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} />);
    expect(screen.getByText("/home/user/project")).toBeInTheDocument();
    expect(screen.queryByText("Board")).not.toBeInTheDocument();
  });

  it("board item shows 'Board' in the subtitle, not the folder", () => {
    const item = makeItem({ type: "board", name: "My Board", folder: "" });
    render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} />);
    expect(screen.getByText("Board")).toBeInTheDocument();
  });

  it("board item renders a Kanban icon", () => {
    const item = makeItem({ type: "board", name: "My Board", folder: "" });
    const { container } = render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} />);
    expect(container.querySelector(".lucide-kanban")).toBeInTheDocument();
  });

  it("workbench item does not render a Kanban icon", () => {
    const item = makeItem({ type: "workbench" });
    const { container } = render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} />);
    expect(container.querySelector(".lucide-kanban")).not.toBeInTheDocument();
  });
});
