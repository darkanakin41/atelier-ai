import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import type { SessionStatus } from "@/lib/sessionStatus";
import { CommandPaletteWorkspaceItem } from "./CommandPaletteWorkspaceItem";

type WorkspaceItem = {
  kind: "workspace";
  id: string;
  type: "workbench" | "board";
  name: string;
  folder: string;
  remoteHost?: string;
  status: SessionStatus;
};

function makeItem(overrides: Partial<WorkspaceItem> = {}): WorkspaceItem {
  return {
    kind: "workspace",
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    status: "idle",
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

  it("highlights the matched characters of the name when matchIndices are given", () => {
    const item = makeItem({ name: "My Project" });
    render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} matchIndices={[3, 4, 5, 6]} />);
    const highlighted = screen.getByText("Proj");
    expect(highlighted.tagName).toBe("SPAN");
    expect(highlighted).toHaveStyle({ color: "var(--primary)" });
  });

  it("renders the name as plain text when there are no matched indices", () => {
    const item = makeItem({ name: "My Project" });
    const { container } = render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} matchIndices={[]} />);
    expect(container.querySelector("span[style*='primary']")).not.toBeInTheDocument();
  });

  it("sets the full name and folder label as title attributes for hover-inspection when truncated", () => {
    const item = makeItem({ name: "My Project", type: "workbench", folder: "/home/user/project" });
    const { container } = render(<CommandPaletteWorkspaceItem {...DEFAULT_PROPS} item={item} />);
    const nameSpan = container.querySelector('[title="My Project"]');
    expect(nameSpan).not.toBeNull();
    expect(screen.getByText("/home/user/project")).toHaveAttribute("title", "/home/user/project");
  });
});
