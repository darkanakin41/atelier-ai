import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { WorkspaceSnapshot } from "@/store/workspaces";

import { RecentCard } from "./RecentCard";

function makeSnapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    id: "snap-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    lastOpenedAt: 1000,
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  snapshot: makeSnapshot(),
  exists: true,
  running: false,
  index: 0,
  onOpen: vi.fn(),
  onDismiss: vi.fn(),
};

describe("RecentCard", () => {
  it("workbench snapshot shows the folder path in the subtitle", () => {
    const snapshot = makeSnapshot({ type: "workbench", folder: "/home/user/project" });
    render(<RecentCard {...DEFAULT_PROPS} snapshot={snapshot} />);
    expect(screen.getByText("/home/user/project")).toBeInTheDocument();
  });

  it("renders a pin icon when pinned is true", () => {
    const { container } = render(<RecentCard {...DEFAULT_PROPS} pinned />);
    expect(container.querySelector(".lucide-pin")).toBeInTheDocument();
  });

  it("does not render a pin icon when pinned is false or omitted", () => {
    const { container } = render(<RecentCard {...DEFAULT_PROPS} />);
    expect(container.querySelector(".lucide-pin")).not.toBeInTheDocument();
  });

  it("calls onDismiss and not onOpen when the dismiss button is clicked", () => {
    const onOpen = vi.fn();
    const onDismiss = vi.fn();
    render(<RecentCard {...DEFAULT_PROPS} onOpen={onOpen} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByLabelText("Remove My Project from recent history"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("calls onOpen when the card body is clicked", () => {
    const onOpen = vi.fn();
    render(<RecentCard {...DEFAULT_PROPS} onOpen={onOpen} />);
    fireEvent.click(screen.getByText("My Project"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
