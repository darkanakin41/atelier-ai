import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";
import type { LeafNode, Session } from "@/lib/workspaceTypes";

const { mockOpen, leavesRef, rowProps, mockAggregateStatus, mockCountByStatus } = vi.hoisted(() => ({
  mockOpen: vi.fn(),
  leavesRef: { value: [] as LeafNode[] },
  rowProps: [] as Array<Record<string, unknown>>,
  mockAggregateStatus: vi.fn(() => "idle" as string),
  mockCountByStatus: vi.fn((sessions: Session[], status: string) => sessions.filter((s) => s.status === status).length),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { workspaces: Workspace[]; activeId: string | null; layouts: Record<string, unknown>; open: typeof mockOpen }) => unknown) =>
    sel({ workspaces: mockWorkspaces, activeId: null, layouts: mockLayouts, open: mockOpen }),
}));

vi.mock("@/lib/sessionStatus", () => ({
  aggregateStatus: mockAggregateStatus,
  countByStatus: mockCountByStatus,
}));

const { mockChangelogEntries } = vi.hoisted(() => ({ mockChangelogEntries: [] as unknown[] }));

vi.mock("@/lib/changelog", () => ({
  get CHANGELOG_ENTRIES() {
    return mockChangelogEntries;
  },
}));

vi.mock("@/lib/paneTree", () => ({
  collectLeaves: vi.fn(() => leavesRef.value),
}));

vi.mock("@/components/molecules/WorkspaceRow", () => ({
  WorkspaceRow: (props: Record<string, unknown>) => {
    rowProps.push(props);
    return <li data-ws-id={String((props.workspace as Workspace).id)} />;
  },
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
let mockLayouts: Record<string, unknown> = {};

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

function makeSession(overrides: Partial<Session> = {}): Session {
  return { sessionId: crypto.randomUUID(), kind: "agent", status: "idle", ...overrides };
}

function leaf(session: Session): LeafNode {
  return { id: crypto.randomUUID(), type: "leaf", session };
}

const EXPANDED_PROPS = { ...DEFAULT_PROPS, collapsed: false as const, width: 240 };

function propsForWorkspace(id: string): Record<string, unknown> | undefined {
  return rowProps.find((p) => (p.workspace as Workspace).id === id);
}

beforeEach(() => {
  mockWorkspaces = [];
  mockLayouts = {};
  leavesRef.value = [];
  rowProps.length = 0;
  mockChangelogEntries.length = 0;
  DEFAULT_PROPS.onNewWorkspace.mockClear();
  DEFAULT_PROPS.onToggleCollapse.mockClear();
  DEFAULT_PROPS.onOpenSettings.mockClear();
  mockOpen.mockClear();
  mockAggregateStatus.mockReset().mockReturnValue("idle");
  mockCountByStatus.mockClear();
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

describe("Sidebar (expanded) hasFlagged", () => {
  it("passes hasFlagged=true when at least one session is flagged", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-flagged" })];
    leavesRef.value = [leaf(makeSession()), leaf(makeSession({ flagged: true }))];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-flagged")?.hasFlagged).toBe(true);
  });

  it("passes hasFlagged=false when no session is flagged", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-clean" })];
    leavesRef.value = [leaf(makeSession()), leaf(makeSession({ flagged: false }))];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-clean")?.hasFlagged).toBe(false);
  });

  it("passes hasFlagged=false when the workspace has no sessions", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-empty" })];
    leavesRef.value = [];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-empty")?.hasFlagged).toBe(false);
  });
});

describe("Sidebar (expanded) blockedCount", () => {
  it("passes blockedCount equal to the number of blocked session leaves", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-mixed" })];
    leavesRef.value = [
      leaf(makeSession({ status: "blocked" })),
      leaf(makeSession({ status: "idle" })),
      leaf(makeSession({ status: "blocked" })),
      leaf(makeSession({ status: "working" })),
    ];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-mixed")?.blockedCount).toBe(2);
  });

  it("passes blockedCount=0 when no session is blocked", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-none" })];
    leavesRef.value = [leaf(makeSession({ status: "idle" })), leaf(makeSession({ status: "working" }))];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-none")?.blockedCount).toBe(0);
  });
});

describe("Sidebar (expanded) empty state", () => {
  it("clicking the empty-state action triggers onNewWorkspace", () => {
    mockWorkspaces = [];
    render(<Sidebar {...EXPANDED_PROPS} />);
    screen.getByText("New workspace").click();
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalled();
  });
});

describe("Sidebar memoization (perf: gitlab#165)", () => {
  it("does not re-walk pane trees or re-sort on a re-render that doesn't change workspaces/layouts", async () => {
    const { collectLeaves } = await import("@/lib/paneTree");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" }), makeWorkspace({ id: "ws-2" })];
    leavesRef.value = [leaf(makeSession())];

    const { rerender } = render(<Sidebar {...EXPANDED_PROPS} />);
    vi.mocked(collectLeaves).mockClear();

    // Same workspaces/layouts references, only an unrelated prop (width) changes —
    // e.g. dragging the sidebar resize handle, or typing in the filter box.
    rerender(<Sidebar {...EXPANDED_PROPS} width={260} />);

    // The pane-tree walk (sessionsById) that feeds both sortWorkspaces and
    // attentionSummary must not re-run — that's the O(workspaces) sweep this
    // fix eliminates from unrelated re-renders.
    expect(collectLeaves).not.toHaveBeenCalled();
  });

  it("does re-walk pane trees when workspaces changes", async () => {
    const { collectLeaves } = await import("@/lib/paneTree");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    leavesRef.value = [leaf(makeSession())];

    const { rerender } = render(<Sidebar {...EXPANDED_PROPS} />);
    vi.mocked(collectLeaves).mockClear();

    mockWorkspaces = [makeWorkspace({ id: "ws-1" }), makeWorkspace({ id: "ws-2" })];
    rerender(<Sidebar {...EXPANDED_PROPS} />);

    expect(collectLeaves).toHaveBeenCalled();
  });

  it("does re-walk pane trees when layouts changes even though workspaces stays the same reference (the actual status-transition case)", async () => {
    const { collectLeaves } = await import("@/lib/paneTree");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    leavesRef.value = [leaf(makeSession())];

    const { rerender } = render(<Sidebar {...EXPANDED_PROPS} />);
    vi.mocked(collectLeaves).mockClear();

    // Same `workspaces` array reference — only `layouts` gets a new object,
    // exactly what a session status transition (applySessionEvent) produces.
    mockLayouts = { "ws-1": {} };
    rerender(<Sidebar {...EXPANDED_PROPS} />);

    expect(collectLeaves).toHaveBeenCalled();
  });
});

describe("Sidebar (expanded) attention rollup", () => {
  it("shows a rollup summary when workspaces need attention", () => {
    mockAggregateStatus.mockReturnValue("blocked");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" }), makeWorkspace({ id: "ws-2" })];
    leavesRef.value = [leaf(makeSession({ status: "blocked" }))];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(screen.getByText("2 blocked")).toBeInTheDocument();
  });

  it("hides the rollup when no workspace needs attention", () => {
    mockAggregateStatus.mockReturnValue("idle");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(screen.queryByText(/blocked|running|done/)).not.toBeInTheDocument();
  });
});

describe("Sidebar version nav item", () => {
  it("expanded: shows the current version below Settings and opens the About tab on click", () => {
    mockChangelogEntries.push({ version: "2.4.0", compareUrl: null, date: "2026-07-01", body: "" });
    render(<Sidebar {...EXPANDED_PROPS} />);

    const versionBtn = screen.getByText("v2.4.0").closest("button");
    expect(versionBtn).toBeTruthy();

    versionBtn!.click();
    expect(DEFAULT_PROPS.onOpenSettings).toHaveBeenCalledWith("about");
  });

  it("expanded: hides the version item when there are no changelog entries", () => {
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.queryByText(/^v\d/)).not.toBeInTheDocument();
  });

  it("collapsed: shows a version button with the version in its title and opens the About tab on click", () => {
    mockChangelogEntries.push({ version: "2.4.0", compareUrl: null, date: "2026-07-01", body: "" });
    render(<Sidebar {...DEFAULT_PROPS} />);

    const versionBtn = screen.getByTitle("Version 2.4.0 — What's new");
    versionBtn.click();
    expect(DEFAULT_PROPS.onOpenSettings).toHaveBeenCalledWith("about");
  });

  it("collapsed: hides the version item when there are no changelog entries", () => {
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.queryByTitle(/Version/)).not.toBeInTheDocument();
  });

  it("clicking the Settings button still opens with no tab argument", () => {
    render(<Sidebar {...EXPANDED_PROPS} />);
    screen.getByText("Settings").closest("button")!.click();
    expect(DEFAULT_PROPS.onOpenSettings).toHaveBeenCalledWith();
  });

  it("collapsed: clicking the Settings button still opens with no tab argument", () => {
    render(<Sidebar {...DEFAULT_PROPS} />);
    screen.getByTitle("Settings").click();
    expect(DEFAULT_PROPS.onOpenSettings).toHaveBeenCalledWith();
  });

  it("collapsed: hides the version item when the changelog entry has a falsy version", () => {
    mockChangelogEntries.push({ version: "", compareUrl: null, date: "2026-07-01", body: "" });
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.queryByTitle(/Version/)).not.toBeInTheDocument();
  });
});
