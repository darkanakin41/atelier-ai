import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { Workspace } from "@/store/workspaces";
import type { LeafNode, Session } from "@/lib/workspaceTypes";

const { mockOpen, leavesRef, rowProps, contextMenuProps, mockAggregateStatus, mockCountByStatus } = vi.hoisted(() => ({
  mockOpen: vi.fn(),
  leavesRef: { value: [] as LeafNode[] },
  rowProps: [] as Array<Record<string, unknown>>,
  contextMenuProps: [] as Array<Record<string, unknown>>,
  mockAggregateStatus: vi.fn(() => "idle" as string),
  mockCountByStatus: vi.fn((sessions: Session[], status: string) => sessions.filter((s) => s.status === status).length),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { workspaces: Workspace[]; activeId: string | null; layouts: Record<string, unknown>; open: typeof mockOpen }) => unknown) =>
    sel({ workspaces: mockWorkspaces, activeId: mockActiveId, layouts: mockLayouts, open: mockOpen }),
}));

type MockProject = { id: string; name: string; host?: string };
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: { projects: MockProject[] }) => unknown) => sel({ projects: mockProjects }),
}));

vi.mock("@/lib/sessionStatus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sessionStatus")>();
  return {
    ...actual,
    aggregateStatus: mockAggregateStatus,
    countByStatus: mockCountByStatus,
    statusAccentColor: vi.fn(() => "hsl(0 0% 0%)"),
  };
});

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
  WorkspaceContextMenu: (props: Record<string, unknown>) => {
    contextMenuProps.push(props);
    return null;
  },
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
import { useSettings } from "@/store/settings";
import { Sidebar } from "./Sidebar";

let mockWorkspaces: Workspace[] = [];
let mockActiveId: string | null = null;
let mockLayouts: Record<string, unknown> = {};
let mockProjects: MockProject[] = [{ id: "p1", name: "atelier-ai" }];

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

const DEFAULT_PROPS = {
  onNewWorkspace: vi.fn(),
  onNewWorkspaceInProject: vi.fn(),
  onOpenWorkspace: vi.fn(),
  onOpenSession: vi.fn(),
  width: 48,
  collapsed: true as const,
  onOpenProject: vi.fn(),
  blockedSessionCount: 0,
  onOpenAttentionQueue: vi.fn(),
  isWorkspaceView: true,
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
  mockActiveId = null;
  mockLayouts = {};
  mockProjects = [{ id: "p1", name: "atelier-ai" }];
  leavesRef.value = [];
  rowProps.length = 0;
  contextMenuProps.length = 0;
  DEFAULT_PROPS.onNewWorkspace.mockClear();
  DEFAULT_PROPS.onOpenWorkspace.mockClear();
  DEFAULT_PROPS.onOpenSession.mockClear();
  DEFAULT_PROPS.onOpenProject.mockClear();
  DEFAULT_PROPS.onOpenAttentionQueue.mockClear();
  mockOpen.mockClear();
  mockAggregateStatus.mockReset().mockReturnValue("idle");
  mockCountByStatus.mockClear();
  useSettings.setState({
    layout: { ...useSettings.getState().layout, collapsedSidebarGroups: [] },
  });
});

describe("Sidebar (collapsed)", () => {
  it("workbench workspace renders a WorkspaceAvatar (shows initial letter)", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-bench", type: "workbench", name: "My Project" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    // WorkspaceAvatar renders the uppercased first character of the workspace name
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("workbench workspace button's accessible name is just the workspace name", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-bench", type: "workbench", name: "My Project" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: "My Project" })).toBeInTheDocument();
  });

  it("workbench workspace button exposes the workspace name as its accessible name", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-bench", type: "workbench", name: "My Project" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: "My Project" })).toBeInTheDocument();
  });

  it("labels the aside landmark", () => {
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.getByRole("navigation", { name: "Projects" })).toBeInTheDocument();
  });

  it("passes an onOpen that calls onOpenWorkspace to the rail's context menu (#334)", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-bench", name: "My Project" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    (contextMenuProps[0].onOpen as () => void)();
    expect(DEFAULT_PROPS.onOpenWorkspace).toHaveBeenCalledWith("ws-bench");
  });
});

describe("Sidebar (collapsed) rail overflow and state indicators", () => {
  it("makes the rail scrollable so workspaces past the visible height stay reachable", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    const { container } = render(<Sidebar {...DEFAULT_PROPS} />);
    expect(container.querySelector("nav")).toHaveClass("overflow-y-auto");
  });

  it("shows a numeric blocked badge on the avatar when the workspace has blocked sessions", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-blocked" })];
    leavesRef.value = [
      leaf(makeSession({ status: "blocked" })),
      leaf(makeSession({ status: "blocked" })),
    ];
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.getByTestId("rail-blocked-badge")).toHaveTextContent("2");
  });

  it("folds the blocked count into the avatar button's accessible name", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-blocked", name: "My Project" })];
    leavesRef.value = [leaf(makeSession({ status: "blocked" }))];
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: "My Project, 1 blocked" })).toBeInTheDocument();
  });

  it("omits the blocked badge when the workspace has no blocked sessions", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-clean" })];
    leavesRef.value = [leaf(makeSession({ status: "idle" }))];
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.queryByTestId("rail-blocked-badge")).not.toBeInTheDocument();
  });

  it("renders a separator between project groups", () => {
    mockProjects = [
      { id: "p1", name: "Alpha" },
      { id: "p2", name: "Beta" },
    ];
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", projectId: "p2" }),
    ];
    const { container } = render(<Sidebar {...DEFAULT_PROPS} />);
    expect(container.querySelectorAll(".bg-border").length).toBeGreaterThan(0);
  });

  it("does not render a separator when there is only one project group", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", projectId: "p1" }),
    ];
    const { container } = render(<Sidebar {...DEFAULT_PROPS} />);
    expect(container.querySelectorAll(".bg-border").length).toBe(0);
  });

  it("pins the attention rollup as a chip at the top of the rail, summing across workspaces", () => {
    mockAggregateStatus.mockReturnValue("blocked");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" }), makeWorkspace({ id: "ws-2" })];
    leavesRef.value = [leaf(makeSession({ status: "blocked" }))];

    render(<Sidebar {...DEFAULT_PROPS} />);

    expect(screen.getByTestId("rail-attention-chip")).toHaveTextContent("2");
  });

  it("gives the attention chip an accessible name matching the full rollup text", () => {
    mockAggregateStatus.mockReturnValue("blocked");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    leavesRef.value = [leaf(makeSession({ status: "blocked" }))];

    render(<Sidebar {...DEFAULT_PROPS} />);

    expect(screen.getByTestId("rail-attention-chip")).toHaveAttribute("aria-label", "1 blocked");
  });

  it("hides the attention chip when no workspace needs attention", () => {
    mockAggregateStatus.mockReturnValue("idle");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    render(<Sidebar {...DEFAULT_PROPS} />);
    expect(screen.queryByTestId("rail-attention-chip")).not.toBeInTheDocument();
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

describe("Sidebar (expanded) hasExited", () => {
  it("passes hasExited=true when all sessions have exited", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-all-exited" })];
    leavesRef.value = [leaf(makeSession({ status: "exited" })), leaf(makeSession({ status: "exited" }))];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-all-exited")?.hasExited).toBe(true);
  });

  it("passes hasExited=false when only some sessions have exited", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-mixed-exit" })];
    leavesRef.value = [leaf(makeSession({ status: "exited" })), leaf(makeSession({ status: "blocked" }))];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-mixed-exit")?.hasExited).toBe(false);
  });

  it("passes hasExited=false when the workspace has no sessions", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-empty-exit" })];
    leavesRef.value = [];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-empty-exit")?.hasExited).toBe(false);
  });
});

describe("Sidebar (expanded) reduced motion", () => {
  it("sets a staggered animationDelay when reduced motion is not preferred", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-motion" })];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-motion")?.style).toEqual({ animationDelay: "0ms" });
  });

  it("omits the animationDelay when prefers-reduced-motion is set", () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;

    mockWorkspaces = [makeWorkspace({ id: "ws-still" })];
    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-still")?.style).toBeUndefined();

    window.matchMedia = original;
  });
});

describe("Sidebar (expanded) empty state", () => {
  it("clicking the empty-state action triggers onNewWorkspace", () => {
    mockProjects = [];
    mockWorkspaces = [];
    render(<Sidebar {...EXPANDED_PROPS} />);
    screen.getByText("New workspace…").click();
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalled();
  });

  it("the header's + button triggers onNewWorkspace, expanded or collapsed", () => {
    mockProjects = [];
    mockWorkspaces = [];
    const { unmount } = render(<Sidebar {...EXPANDED_PROPS} />);
    screen.getByRole("button", { name: "New workspace" }).click();
    unmount();
    render(<Sidebar {...DEFAULT_PROPS} collapsed />);
    screen.getByRole("button", { name: "New workspace" }).click();
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalledTimes(2);
  });

  it("labels the aside landmark", () => {
    mockProjects = [];
    mockWorkspaces = [];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByRole("navigation", { name: "Projects" })).toBeInTheDocument();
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

    render(<Sidebar {...EXPANDED_PROPS} blockedSessionCount={2} />);

    expect(screen.getAllByText("2 blocked").length).toBeGreaterThan(0);
  });

  it("hides the rollup when no workspace needs attention", () => {
    mockAggregateStatus.mockReturnValue("idle");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];

    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(screen.queryByText(/blocked|running|done/)).not.toBeInTheDocument();
  });

  it("renders the rollup as a clickable band when there are blocked sessions", () => {
    mockAggregateStatus.mockReturnValue("blocked");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    leavesRef.value = [leaf(makeSession({ status: "blocked" }))];

    render(<Sidebar {...EXPANDED_PROPS} blockedSessionCount={1} />);

    fireEvent.click(screen.getByRole("button", { name: "1 blocked" }));
    expect(DEFAULT_PROPS.onOpenAttentionQueue).toHaveBeenCalled();
  });

  it("renders the rollup as plain, non-interactive text when nothing is blocked", () => {
    mockAggregateStatus.mockReturnValue("working");
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    leavesRef.value = [leaf(makeSession({ status: "working" }))];

    render(<Sidebar {...EXPANDED_PROPS} blockedSessionCount={0} />);

    expect(screen.getAllByText("1 running").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "1 running" })).not.toBeInTheDocument();
  });
});

describe("Sidebar (expanded) grouping", () => {
  it("groups workspaces under a project header", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", folder: "/home/me/atelier-ai" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByText("atelier-ai")).toBeInTheDocument();
  });

  it("calls onOpenProject with the project id when the group label is clicked", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", projectId: "p1" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.click(screen.getByText("atelier-ai"));
    expect(DEFAULT_PROPS.onOpenProject).toHaveBeenCalledWith("p1");
  });

  it("shows the group's host indicator when its project has a remote host", () => {
    mockProjects = [{ id: "p1", name: "Remote", host: "myhost" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", projectId: "p1" })];
    const { container } = render(<Sidebar {...EXPANDED_PROPS} />);
    expect(container.querySelector(".lucide-server")).toBeInTheDocument();
  });

  it("renders pinned workspaces in their own section, outside any group header", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-pinned", pinned: true, folder: "/home/me/repo" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(propsForWorkspace("ws-pinned")).toBeTruthy();
    expect(screen.queryByText("repo")).not.toBeInTheDocument();
  });

  it("clicking a group header collapses its workspaces, clicking again expands them", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", folder: "/home/me/atelier-ai" })];
    const { container } = render(<Sidebar {...EXPANDED_PROPS} />);
    expect(container.querySelector('[data-ws-id="ws-1"]')).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Collapse / }));
    expect(container.querySelector('[data-ws-id="ws-1"]')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Expand / }));
    expect(container.querySelector('[data-ws-id="ws-1"]')).toBeInTheDocument();
  });

  it("persists a collapsed group across a remount (#274)", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", folder: "/home/me/atelier-ai" })];
    const { container, unmount } = render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: /^Collapse / }));
    expect(container.querySelector('[data-ws-id="ws-1"]')).not.toBeInTheDocument();
    unmount();

    const { container: remounted } = render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByRole("button", { name: /^Expand / })).toBeInTheDocument();
    expect(remounted.querySelector('[data-ws-id="ws-1"]')).not.toBeInTheDocument();
  });

  it("group toggle exposes aria-expanded and aria-controls pointing at the workspace list's id", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", folder: "/home/me/atelier-ai" })];
    render(<Sidebar {...EXPANDED_PROPS} />);

    const toggle = screen.getByRole("button", { name: /^Collapse / });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panelId = toggle.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId!)).toBeInTheDocument();

    fireEvent.click(toggle);
    const collapsedToggle = screen.getByRole("button", { name: /^Expand / });
    expect(collapsedToggle).toHaveAttribute("aria-expanded", "false");
    expect(collapsedToggle).not.toHaveAttribute("aria-controls");
    expect(document.getElementById(panelId!)).not.toBeInTheDocument();
  });

  it("keeps the project grouping intact and hides non-matching rows when the filter box has text", () => {
    mockProjects = [{ id: "p1", name: "Group One" }];
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Beta", folder: "/home/me/beta", projectId: "p1" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    // Clear the initial unfiltered render's props so the assertions below
    // only see the post-filter render's rows (propsForWorkspace finds the
    // first match, and rowProps accumulates across renders).
    rowProps.length = 0;
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });

    // Group header stays — grouping is never flattened while filtering.
    expect(screen.getByText("Group One")).toBeInTheDocument();
    expect(propsForWorkspace("ws-1")).toBeTruthy();
    expect(propsForWorkspace("ws-2")).toBeFalsy();
  });

  it("matches on folder as well as name", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/special-folder" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    rowProps.length = 0;
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "special-folder" } });
    expect(propsForWorkspace("ws-1")).toBeTruthy();
  });

  it("matches on the workspace's project name", () => {
    mockProjects = [{ id: "p1", name: "Special Project" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha", projectId: "p1" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    rowProps.length = 0;
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "special project" } });
    expect(propsForWorkspace("ws-1")).toBeTruthy();
  });

  it("force-expands a collapsed group that contains a match while filtering", () => {
    mockProjects = [{ id: "p1", name: "Group One" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha", projectId: "p1" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: /^Collapse / }));
    rowProps.length = 0;

    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });

    expect(propsForWorkspace("ws-1")).toBeTruthy();
    expect(screen.queryByText("No matches.")).not.toBeInTheDocument();
  });

  it("leaves a collapsed group collapsed when it has no match, even while another group matches", () => {
    mockProjects = [
      { id: "p1", name: "AAA No Match Group" },
      { id: "p2", name: "ZZZ Match Group" },
    ];
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Zulu", folder: "/home/me/zulu", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Alpha", folder: "/home/me/alpha", projectId: "p2" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "Collapse AAA No Match Group" }));
    rowProps.length = 0;

    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });

    expect(propsForWorkspace("ws-1")).toBeFalsy();
    expect(propsForWorkspace("ws-2")).toBeTruthy();
  });

  it('shows "No matches." when a filter query matches no workspace', () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta", folder: "/home/me/beta" }),
      makeWorkspace({ id: "ws-3", name: "Gamma", folder: "/home/me/gamma" }),
      makeWorkspace({ id: "ws-4", name: "Delta", folder: "/home/me/delta" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "zzz-no-match" } });
    expect(screen.getByText("No matches.")).toBeInTheDocument();
    expect(screen.queryByText("No workspaces yet.")).not.toBeInTheDocument();
  });

  it("does not show \"No matches.\" when only a pinned workspace matches (hasAnyMatch must include pinned)", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-pinned", name: "Alpha", folder: "/home/me/alpha", pinned: true }),
      makeWorkspace({ id: "ws-grouped", name: "Beta", folder: "/home/me/beta" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    rowProps.length = 0;
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });

    expect(screen.queryByText("No matches.")).not.toBeInTheDocument();
    expect(propsForWorkspace("ws-pinned")).toBeTruthy();
    expect(propsForWorkspace("ws-grouped")).toBeFalsy();
  });

  it("does not show a clear button or match count while the filter is empty", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.queryByLabelText("Clear filter")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows a clear button and a match count once the filter has text, and the button clears it and refocuses the input", () => {
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta", folder: "/home/me/beta" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    const input = screen.getByLabelText("Filter workspaces");
    fireEvent.change(input, { target: { value: "alpha" } });

    expect(screen.getByRole("status")).toHaveTextContent("1");
    const clearButton = screen.getByLabelText("Clear filter");
    expect(clearButton).toBeInTheDocument();

    fireEvent.click(clearButton);
    expect(input).toHaveValue("");
    expect(screen.queryByLabelText("Clear filter")).not.toBeInTheDocument();
    expect(input).toHaveFocus();
  });

  it("shows a zero match count when the filter matches nothing", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "zzz-no-match" } });

    expect(screen.getByText("No matches.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("0");
  });

  it("updates a group's header count to the filtered count, not the group's full size", () => {
    mockProjects = [{ id: "p1", name: "Group One" }];
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", name: "Beta", folder: "/home/me/beta", projectId: "p1" }),
    ];
    const { container } = render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });

    const groupHeader = container.querySelector('[data-group-key="p1"]');
    expect(groupHeader).toHaveTextContent("Group One1");
    expect(groupHeader).not.toHaveTextContent("Group One2");
  });

  it("clears the filter when Escape is pressed in the filter input", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    const input = screen.getByLabelText("Filter workspaces");
    fireEvent.change(input, { target: { value: "alpha" } });
    expect(input).toHaveValue("alpha");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
  });

  it("renders the filter box even with 3 or fewer workspaces", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" }), makeWorkspace({ id: "ws-2" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByLabelText("Filter workspaces")).toBeInTheDocument();
  });

  it("renders a group for a project with zero workspaces, with a New workspace affordance", () => {
    mockProjects = [{ id: "p1", name: "Has Workspace" }, { id: "p2", name: "Empty Project" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", projectId: "p1" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByText("Empty Project")).toBeInTheDocument();
    expect(screen.getByText("New workspace")).toBeInTheDocument();
  });

  it("opens the New workspace dialog for the empty group's project when its affordance is clicked", () => {
    mockProjects = [{ id: "p1", name: "Has Workspace" }, { id: "p2", name: "Empty Project" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", projectId: "p1" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.click(screen.getByText("New workspace"));
    expect(DEFAULT_PROPS.onNewWorkspaceInProject).toHaveBeenCalledWith("p2");
    expect(DEFAULT_PROPS.onOpenProject).not.toHaveBeenCalled();
  });

  it("hides an empty project group's New workspace affordance while filtering", () => {
    mockProjects = [{ id: "p1", name: "Has Workspace" }, { id: "p2", name: "Empty Project" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "Alpha", folder: "/home/me/alpha", projectId: "p1" })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "alpha" } });

    expect(screen.getByText("Empty Project")).toBeInTheDocument();
    expect(screen.queryByText("New workspace")).not.toBeInTheDocument();
  });

  it("shows a freshly created project's empty group instead of the blanket empty state, even with zero workspaces anywhere", () => {
    mockProjects = [{ id: "p1", name: "Brand New Project" }];
    mockWorkspaces = [];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.getByText("Brand New Project")).toBeInTheDocument();
    expect(screen.queryByText("No workspaces yet.")).not.toBeInTheDocument();
  });

  it("does not render an empty group for a project whose only workspaces are pinned", () => {
    mockProjects = [{ id: "p1", name: "All Pinned" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-pinned", projectId: "p1", pinned: true })];
    render(<Sidebar {...EXPANDED_PROPS} />);
    expect(screen.queryByText("All Pinned")).not.toBeInTheDocument();
  });
});

describe("Sidebar (collapsed) grouping", () => {
  it("does not render an orphan divider for a project with zero workspaces", () => {
    mockProjects = [{ id: "p1", name: "Has Workspace" }, { id: "p2", name: "Empty Project" }];
    mockWorkspaces = [makeWorkspace({ id: "ws-1", projectId: "p1" })];
    const { container } = render(<Sidebar {...DEFAULT_PROPS} />);
    expect(container.querySelectorAll(".bg-border")).toHaveLength(0);
  });
});

describe("Sidebar active highlight vs. isWorkspaceView (gitlab#276)", () => {
  it("expanded: highlights the active workspace's row when the workspace view is showing", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    render(<Sidebar {...EXPANDED_PROPS} isWorkspaceView />);
    expect(propsForWorkspace("ws-1")?.active).toBe(true);
  });

  it("expanded: does not highlight the active workspace's row while Settings/Dashboard/a Project screen covers it", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    render(<Sidebar {...EXPANDED_PROPS} isWorkspaceView={false} />);
    expect(propsForWorkspace("ws-1")?.active).toBe(false);
  });

  it("collapsed: highlights the active workspace's avatar when the workspace view is showing", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
    mockActiveId = "ws-1";
    render(<Sidebar {...DEFAULT_PROPS} isWorkspaceView />);
    expect(screen.getByRole("button", { name: "My Project" })).toHaveClass("bg-primary/10");
  });

  it("collapsed: does not highlight the active workspace's avatar while another screen covers it", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
    mockActiveId = "ws-1";
    render(<Sidebar {...DEFAULT_PROPS} isWorkspaceView={false} />);
    expect(screen.getByRole("button", { name: "My Project" })).not.toHaveClass("bg-primary/10");
  });

  it("collapsed: marks only the active, in-view workspace's avatar as aria-current", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
    mockActiveId = "ws-1";
    const { rerender } = render(<Sidebar {...DEFAULT_PROPS} isWorkspaceView />);
    expect(screen.getByRole("button", { name: "My Project" })).toHaveAttribute("aria-current", "page");
    rerender(<Sidebar {...DEFAULT_PROPS} isWorkspaceView={false} />);
    expect(screen.getByRole("button", { name: "My Project" })).not.toHaveAttribute("aria-current");
  });

  it("expanded: marks the project whose screen is showing as aria-current", () => {
    mockProjects = [{ id: "p1", name: "Group One" }, { id: "p2", name: "Group Two" }];
    mockWorkspaces = [
      makeWorkspace({ id: "ws-1", projectId: "p1" }),
      makeWorkspace({ id: "ws-2", projectId: "p2" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} isWorkspaceView={false} activeProjectId="p2" />);
    const current = screen.getAllByRole("button", { current: "page" });
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("Group Two");
  });
});

describe("Sidebar (expanded) scope filter", () => {
  function localWorkspace(overrides: Partial<Workspace> = {}): Workspace {
    return makeWorkspace({ id: "ws-local", name: "Local One", folder: "/home/me/local", remoteHost: undefined, ...overrides });
  }

  function remoteWorkspace(overrides: Partial<Workspace> = {}): Workspace {
    return makeWorkspace({ id: "ws-remote", name: "Remote One", folder: "/home/me/remote", remoteHost: "prod", ...overrides });
  }

  it("shows both local and remote workspaces on All", () => {
    mockWorkspaces = [localWorkspace(), remoteWorkspace()];
    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(propsForWorkspace("ws-local")).toBeTruthy();
    expect(propsForWorkspace("ws-remote")).toBeTruthy();
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  });

  it("filters to workspaces with no remote host when Local is selected", () => {
    mockWorkspaces = [localWorkspace(), remoteWorkspace()];
    render(<Sidebar {...EXPANDED_PROPS} />);
    rowProps.length = 0;

    fireEvent.click(screen.getByRole("button", { name: "Local" }));

    expect(propsForWorkspace("ws-local")).toBeTruthy();
    expect(propsForWorkspace("ws-remote")).toBeFalsy();
    expect(screen.getByRole("button", { name: "Local" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
  });

  it("filters to workspaces with a remote host when Remote is selected", () => {
    mockWorkspaces = [localWorkspace(), remoteWorkspace()];
    render(<Sidebar {...EXPANDED_PROPS} />);
    rowProps.length = 0;

    fireEvent.click(screen.getByRole("button", { name: "Remote" }));

    expect(propsForWorkspace("ws-local")).toBeFalsy();
    expect(propsForWorkspace("ws-remote")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remote" })).toHaveAttribute("aria-pressed", "true");
  });

  it("combines the scope with the text filter", () => {
    mockWorkspaces = [
      localWorkspace({ id: "ws-local-beta", name: "Beta", folder: "/home/me/beta-local" }),
      remoteWorkspace({ id: "ws-remote-beta", name: "Beta", folder: "/home/me/beta-remote" }),
      remoteWorkspace({ id: "ws-remote-alpha", name: "Alpha", folder: "/home/me/alpha-remote" }),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);
    rowProps.length = 0;

    fireEvent.change(screen.getByLabelText("Filter workspaces"), { target: { value: "beta" } });
    rowProps.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Remote" }));

    expect(propsForWorkspace("ws-local-beta")).toBeFalsy();
    expect(propsForWorkspace("ws-remote-alpha")).toBeFalsy();
    expect(propsForWorkspace("ws-remote-beta")).toBeTruthy();
  });

  it("shows the no-matches state when the scope excludes every workspace", () => {
    mockWorkspaces = [localWorkspace({ name: "Alpha", folder: "/home/me/alpha" })];
    render(<Sidebar {...EXPANDED_PROPS} />);

    fireEvent.click(screen.getByRole("button", { name: "Remote" }));

    expect(screen.getByText("No matches.")).toBeInTheDocument();
    expect(screen.queryByText("No workspaces yet.")).not.toBeInTheDocument();
  });
});

describe("Sidebar (expanded) session layer", () => {
  it("renders session rows for the active workspace only", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" }), makeWorkspace({ id: "ws-2" })];
    mockActiveId = "ws-1";
    leavesRef.value = [
      leaf(makeSession({ sessionId: "s1", name: "Build" })),
      leaf(makeSession({ sessionId: "s2", name: "Test" })),
    ];

    const { container } = render(<Sidebar {...EXPANDED_PROPS} />);

    // Two leaves shared by both workspaces, but only the active one gets a layer.
    expect(container.querySelectorAll("[data-session-row]")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /^Build, / })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Test, / })).toBeInTheDocument();
  });

  it("does not render the session layer when the workspace view is covered by another screen", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    leavesRef.value = [leaf(makeSession({ sessionId: "s1", name: "Build" }))];

    const { container } = render(<Sidebar {...EXPANDED_PROPS} isWorkspaceView={false} />);

    expect(container.querySelectorAll("[data-session-row]")).toHaveLength(0);
  });

  it("does not render session rows in the collapsed rail", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    leavesRef.value = [leaf(makeSession({ sessionId: "s1", name: "Build" }))];

    const { container } = render(<Sidebar {...DEFAULT_PROPS} collapsed />);

    expect(container.querySelectorAll("[data-session-row]")).toHaveLength(0);
  });

  it("calls onOpenSession with the workspace and session ids when a session is clicked", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    leavesRef.value = [leaf(makeSession({ sessionId: "s1", name: "Build" }))];
    render(<Sidebar {...EXPANDED_PROPS} />);

    fireEvent.click(screen.getByRole("button", { name: /^Build, / }));

    expect(DEFAULT_PROPS.onOpenSession).toHaveBeenCalledWith("ws-1", "s1");
  });

  it("exposes status in a session's accessible name and marks blocked sessions as needing you", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    leavesRef.value = [leaf(makeSession({ sessionId: "s1", name: "Build", status: "blocked" }))];
    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(screen.getByRole("button", { name: "Build, Needs your input" })).toBeInTheDocument();
    expect(screen.getByText("needs you")).toBeInTheDocument();
  });

  it("gives the active session a subtle background", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    mockLayouts = { "ws-1": { activeSessionId: "s1" } };
    leavesRef.value = [
      leaf(makeSession({ sessionId: "s1", name: "Build" })),
      leaf(makeSession({ sessionId: "s2", name: "Test" })),
    ];
    render(<Sidebar {...EXPANDED_PROPS} />);

    expect(screen.getByRole("button", { name: /^Build, / })).toHaveClass("bg-muted");
    expect(screen.getByRole("button", { name: /^Test, / })).not.toHaveClass("bg-muted");
    expect(screen.getByRole("button", { name: /^Build, / })).toHaveAttribute("aria-current", "true");
  });

  it("keeps session buttons tabbable but out of the workspace rows' arrow-key loop", () => {
    mockWorkspaces = [makeWorkspace({ id: "ws-1" })];
    mockActiveId = "ws-1";
    leavesRef.value = [leaf(makeSession({ sessionId: "s1", name: "Build" }))];
    render(<Sidebar {...EXPANDED_PROPS} />);

    const sessionButton = screen.getByRole("button", { name: /^Build, / });
    expect(sessionButton).not.toHaveAttribute("data-ws-btn");
    expect(sessionButton).toHaveProperty("tagName", "BUTTON");
    // ArrowDown on a non-row button is left to the browser (not swallowed).
    expect(fireEvent.keyDown(sessionButton, { key: "ArrowDown" })).toBe(true);
  });
});
