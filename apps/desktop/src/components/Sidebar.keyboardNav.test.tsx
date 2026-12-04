import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { Workspace } from "@/store/workspaces";

const { mockRename, mockRemove } = vi.hoisted(() => ({
  mockRename: vi.fn(),
  mockRemove: vi.fn(),
}));

let mockWorkspaces: Workspace[] = [];

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: {
    workspaces: Workspace[];
    activeId: string | null;
    layouts: Record<string, unknown>;
    rename: typeof mockRename;
    remove: typeof mockRemove;
  }) => unknown) => sel({ workspaces: mockWorkspaces, activeId: null, layouts: {}, rename: mockRename, remove: mockRemove }),
}));

type MockProject = { id: string; name: string; host?: string };
let mockProjects: MockProject[] = [];
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: { projects: MockProject[] }) => unknown) => sel({ projects: mockProjects }),
}));

vi.mock("@/lib/paneTree", () => ({
  collectLeaves: vi.fn(() => []),
}));

vi.mock("@/components/molecules/WorkspaceContextMenu", () => ({
  WorkspaceContextMenu: () => null,
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { useSettings } from "@/store/settings";
import { Sidebar } from "./Sidebar";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
    createdAt: Date.now(),
    sessionCount: 0,
    remoteHost: undefined,
    lastOpenedAt: undefined,
    env: {},
    ...overrides,
  };
}

const PROPS = {
  onNewWorkspace: vi.fn(),
  onOpenWorkspace: vi.fn(),
  onOpenSession: vi.fn(),
  width: 240,
  collapsed: false as const,
  isWorkspaceView: true,
  onOpenProject: vi.fn(),
  blockedSessionCount: 0,
  onOpenAttentionQueue: vi.fn(),
};

beforeEach(() => {
  mockWorkspaces = [];
  mockProjects = [
    { id: "p1", name: "Alpha Project" },
    { id: "p2", name: "Beta Project" },
  ];
  useSettings.setState({
    layout: { ...useSettings.getState().layout, collapsedSidebarGroups: [] },
  });
});

describe("Sidebar keyboard navigation (#282)", () => {
  it("ArrowDown crosses from one group's last row into the next group's first row", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Row B", projectId: "p2" }),
    ];
    render(<Sidebar {...PROPS} />);

    const rowA = screen.getByText("Row A").closest("[data-ws-btn]") as HTMLElement;
    const rowB = screen.getByText("Row B").closest("[data-ws-btn]") as HTMLElement;
    rowA.focus();
    fireEvent.keyDown(rowA, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowB);
  });

  it("ArrowUp crosses from a group's first row back into the previous group's last row", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Row B", projectId: "p2" }),
    ];
    render(<Sidebar {...PROPS} />);

    const rowA = screen.getByText("Row A").closest("[data-ws-btn]") as HTMLElement;
    const rowB = screen.getByText("Row B").closest("[data-ws-btn]") as HTMLElement;
    rowB.focus();
    fireEvent.keyDown(rowB, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rowA);
  });

  it("ArrowLeft on a focused row collapses its group and moves focus to the group's toggle", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" })];
    render(<Sidebar {...PROPS} />);

    const rowA = screen.getByText("Row A").closest("[data-ws-btn]") as HTMLElement;
    const toggle = document.getElementById("group-toggle-p1") as HTMLElement;
    rowA.focus();
    fireEvent.keyDown(rowA, { key: "ArrowLeft" });

    expect(screen.queryByText("Row A")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(toggle);
  });

  it("ArrowLeft on a button that is neither a row nor the group's own toggle does not collapse the group", () => {
    mockWorkspaces = [];
    mockProjects = [{ id: "p1", name: "Empty Project" }];
    render(<Sidebar {...PROPS} />);

    // The empty group's "New workspace" affordance sits inside the same
    // data-group-key container as the row list, but must not be treated as a
    // roving-tabindex target — only rows and the group's own toggle are.
    const newWorkspaceButton = screen.getByText("New workspace").closest("button") as HTMLElement;
    newWorkspaceButton.focus();
    fireEvent.keyDown(newWorkspaceButton, { key: "ArrowLeft" });

    expect(screen.getByText("Empty Project")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Collapse / })).toBeInTheDocument();
  });

  it("Space on a focused row is left to the browser's native activation, not swallowed as type-ahead", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" })];
    render(<Sidebar {...PROPS} />);

    const rowA = screen.getByText("Row A").closest("[data-ws-btn]") as HTMLElement;
    rowA.focus();
    // fireEvent.keyDown returns false only when the handler called preventDefault.
    const notPrevented = fireEvent.keyDown(rowA, { key: " " });
    expect(notPrevented).toBe(true);
  });

  it("refining a type-ahead query keeps focus anchored instead of skipping past the current match", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Beta", projectId: "p2" }),
    ];
    mockProjects.push({ id: "p3", name: "Gamma Project" });
    render(<Sidebar {...PROPS} />);

    const alpha = screen.getByText("Alpha").closest("[data-ws-btn]") as HTMLElement;
    const beta = screen.getByText("Beta").closest("[data-ws-btn]") as HTMLElement;
    alpha.focus();
    fireEvent.keyDown(alpha, { key: "b" });
    expect(document.activeElement).toBe(beta);
    fireEvent.keyDown(beta, { key: "e" });
    expect(document.activeElement).toBe(beta);
  });

  it("ArrowRight on a collapsed group's toggle expands it", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" })];
    useSettings.setState({
      layout: { ...useSettings.getState().layout, collapsedSidebarGroups: ["p1"] },
    });
    render(<Sidebar {...PROPS} />);

    expect(screen.queryByText("Row A")).not.toBeInTheDocument();
    const toggle = document.getElementById("group-toggle-p1") as HTMLElement;
    toggle.focus();
    fireEvent.keyDown(toggle, { key: "ArrowRight" });

    expect(screen.getByText("Row A")).toBeInTheDocument();
  });

  it("typing a prefix jumps focus to the next row across group boundaries", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Apple", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Banana", projectId: "p2" }),
    ];
    render(<Sidebar {...PROPS} />);

    const apple = screen.getByText("Apple").closest("[data-ws-btn]") as HTMLElement;
    const banana = screen.getByText("Banana").closest("[data-ws-btn]") as HTMLElement;
    apple.focus();
    fireEvent.keyDown(apple, { key: "b" });
    expect(document.activeElement).toBe(banana);
  });

  it("dispatching focus-sidebar focuses the first workspace row", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" })];
    render(<Sidebar {...PROPS} />);

    const rowA = screen.getByText("Row A").closest("[data-ws-btn]") as HTMLElement;
    window.dispatchEvent(new Event("focus-sidebar"));
    expect(document.activeElement).toBe(rowA);
  });

  it("treats Space as a name character once a type-ahead buffer is already active", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "My Project", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Other", projectId: "p2" }),
    ];
    render(<Sidebar {...PROPS} />);

    const myProject = screen.getByText("My Project").closest("[data-ws-btn]") as HTMLElement;
    const other = screen.getByText("Other").closest("[data-ws-btn]") as HTMLElement;
    other.focus();
    fireEvent.keyDown(other, { key: "m" });
    fireEvent.keyDown(myProject, { key: "y" });
    const notPrevented = fireEvent.keyDown(myProject, { key: " " });
    expect(notPrevented).toBe(false); // consumed as a buffer character, not left for native Space-activate
    fireEvent.keyDown(myProject, { key: "p" });
    expect(document.activeElement).toBe(myProject);
  });

  it("resets the type-ahead buffer after the debounce window elapses", () => {
    vi.useFakeTimers();
    try {
      mockWorkspaces = [
        makeWorkspace({ id: "ws-1", name: "Apple", projectId: "p1" }),
        makeWorkspace({ id: "ws-2", name: "Banana", projectId: "p2" }),
      ];
      render(<Sidebar {...PROPS} />);

      const apple = screen.getByText("Apple").closest("[data-ws-btn]") as HTMLElement;
      const banana = screen.getByText("Banana").closest("[data-ws-btn]") as HTMLElement;
      apple.focus();
      fireEvent.keyDown(apple, { key: "b" });
      expect(document.activeElement).toBe(banana);

      vi.advanceTimersByTime(700);

      // A fresh "a" after the buffer reset should jump from scratch (to Apple,
      // the only "a" match), not be read as a stale "ba" continuation.
      fireEvent.keyDown(banana, { key: "a" });
      expect(document.activeElement).toBe(apple);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not stop propagation, so a window-level shortcut (e.g. Ctrl+Alt+ArrowDown to split the pane) still fires while a row is focused", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Row A", projectId: "p1" })];
    render(<Sidebar {...PROPS} />);

    const rowA = screen.getByText("Row A").closest("[data-ws-btn]") as HTMLElement;
    rowA.focus();

    const windowListener = vi.fn();
    window.addEventListener("keydown", windowListener);
    fireEvent.keyDown(rowA, { key: "ArrowDown", ctrlKey: true, altKey: true });
    fireEvent.keyDown(rowA, { key: "?" });
    window.removeEventListener("keydown", windowListener);

    expect(windowListener).toHaveBeenCalledTimes(2);
  });
});
