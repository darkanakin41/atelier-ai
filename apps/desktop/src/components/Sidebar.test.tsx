import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockOpen } = vi.hoisted(() => ({
  mockOpen: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { workspaces: Workspace[]; activeId: string | null; layouts: Record<string, unknown>; open: typeof mockOpen }) => unknown) =>
    sel({ workspaces: mockWorkspaces, activeId: null, layouts: {}, open: mockOpen }),
}));

vi.mock("@/lib/sessionStatus", () => ({
  aggregateStatus: vi.fn(() => "idle"),
}));

vi.mock("@/lib/paneTree", () => ({
  collectLeaves: vi.fn(() => []),
}));

vi.mock("@/components/molecules/WorkspaceContextMenu", () => ({
  WorkspaceContextMenu: () => null,
}));

vi.mock("@/components/molecules/BackendStatus", () => ({
  BackendStatus: () => null,
}));

vi.mock("@/components/atoms/ImportWorkspaceButton", () => ({
  ImportWorkspaceButton: () => null,
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

vi.mock("@/components/ui/context-menu", () => ({
  ContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  ContextMenuTrigger: ({ children }: { children: React.ReactNode; asChild?: boolean }) => <>{children}</>,
}));

import React from "react";
import { Sidebar } from "./Sidebar";

let mockWorkspaces: Workspace[] = [];

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: Date.now(),
    sessionCount: 0,
    remoteHost: undefined,
    lastOpenedAt: undefined,
    env: {},
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  onNewWorkspace: vi.fn(),
  width: 48,
  collapsed: true as const,
  onToggleCollapse: vi.fn(),
  onOpenSettings: vi.fn(),
};

beforeEach(() => {
  mockWorkspaces = [];
  DEFAULT_PROPS.onNewWorkspace.mockClear();
  DEFAULT_PROPS.onToggleCollapse.mockClear();
  DEFAULT_PROPS.onOpenSettings.mockClear();
  mockOpen.mockClear();
});

describe("Sidebar (collapsed)", () => {
  it("board workspace renders a .lucide-kanban icon instead of WorkspaceAvatar", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-board", type: "board", name: "My Board" })];
    const { container } = render(<Sidebar {...DEFAULT_PROPS} />);
    expect(container.querySelector(".lucide-kanban")).toBeInTheDocument();
  });

  it("workbench workspace renders a WorkspaceAvatar (shows initial letter), not a kanban icon", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-bench", type: "workbench", name: "My Project" })];
    const { container } = render(<Sidebar {...DEFAULT_PROPS} />);
    expect(container.querySelector(".lucide-kanban")).not.toBeInTheDocument();
    // WorkspaceAvatar renders the uppercased first character of the workspace name
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it('board workspace button title includes "(Board)"', () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-board", type: "board", name: "My Board" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    const buttons = screen.getAllByRole("button");
    const workspaceBtn = buttons.find((b) => b.getAttribute("title")?.includes("My Board"));
    expect(workspaceBtn?.getAttribute("title")).toBe("My Board (Board)");
  });

  it("workbench workspace button title is just the workspace name", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-bench", type: "workbench", name: "My Project" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    const buttons = screen.getAllByRole("button");
    const workspaceBtn = buttons.find((b) => b.getAttribute("title") === "My Project");
    expect(workspaceBtn).toBeTruthy();
    expect(workspaceBtn?.getAttribute("title")).not.toContain("(Board)");
  });
});
