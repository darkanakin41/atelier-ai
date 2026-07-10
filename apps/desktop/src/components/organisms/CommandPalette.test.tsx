import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { Workspace, WorkspaceSnapshot } from "@/store/workspaces";

const mockState = vi.hoisted(() => ({
  workspaces: [] as Workspace[],
  layouts: {} as Record<string, unknown>,
  history: [] as WorkspaceSnapshot[],
  create: vi.fn(),
  open: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockState) => unknown) => sel(mockState),
}));

import { CommandPalette } from "./CommandPalette";

const DEFAULT_PROPS = {
  open: true,
  onClose: vi.fn(),
  onSelectWorkspace: vi.fn(),
  onNewWorkspace: vi.fn(),
  onOpenSettings: vi.fn(),
  onShowShortcuts: vi.fn(),
  sessionActionsEnabled: false,
  hasFocusedSession: false,
  onNewTerminalSession: vi.fn(),
  onNewAgentSession: vi.fn(),
  onSplitHorizontal: vi.fn(),
  onSplitVertical: vi.fn(),
  onCloseFocusedPane: vi.fn(),
};

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: 1000,
    sessionCount: 0,
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    id: "snap-1",
    type: "workbench",
    name: "Old Project",
    folder: "/home/user/old",
    agentId: "claude",
    lastOpenedAt: 1000,
    ...overrides,
  };
}

beforeEach(() => {
  mockState.workspaces = [];
  mockState.layouts = {};
  mockState.history = [];
  mockState.create.mockClear().mockResolvedValue("new-ws-id");
  mockState.open.mockClear();
  DEFAULT_PROPS.onClose.mockClear();
  DEFAULT_PROPS.onSelectWorkspace.mockClear();
  DEFAULT_PROPS.onNewWorkspace.mockClear();
  DEFAULT_PROPS.onOpenSettings.mockClear();
  DEFAULT_PROPS.onShowShortcuts.mockClear();
  DEFAULT_PROPS.onNewTerminalSession.mockClear();
  DEFAULT_PROPS.onNewAgentSession.mockClear();
  DEFAULT_PROPS.onSplitHorizontal.mockClear();
  DEFAULT_PROPS.onSplitVertical.mockClear();
  DEFAULT_PROPS.onCloseFocusedPane.mockClear();
  // jsdom stubs
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  global.requestAnimationFrame = (cb) => { cb(0); return 0; };
});

describe("CommandPalette", () => {
  it("renders nothing when closed", () => {
    render(<CommandPalette {...DEFAULT_PROPS} open={false} />);
    expect(screen.queryByRole("textbox", { name: "Search workspaces" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders the search input when open", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByRole("textbox", { name: "Search workspaces" })).toBeInTheDocument();
  });

  it("renders the palette content in a focus-trapping dialog", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows empty state when no results match a query", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "zzznomatch" },
    });
    expect(screen.getByText("No workspaces found.")).toBeInTheDocument();
  });

  it("shows workspace items", () => {
    mockState.workspaces = [makeWorkspace({ name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("filters workspaces by name case-insensitively", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha Project" }),
      makeWorkspace({ id: "ws-2", name: "Beta Project" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "alpha" },
    });
    expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    expect(screen.queryByText("Beta Project")).not.toBeInTheDocument();
  });

  it("filters workspaces by folder path", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "App", folder: "/home/user/frontend" }),
      makeWorkspace({ id: "ws-2", name: "API", folder: "/home/user/backend" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "frontend" },
    });
    expect(screen.getByText("App")).toBeInTheDocument();
    expect(screen.queryByText("API")).not.toBeInTheDocument();
  });

  it("shows ghost items from history not present in current workspaces", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-live" })];
    mockState.history = [
      makeSnapshot({ id: "ws-live", name: "Live (should be hidden)" }),
      makeSnapshot({ id: "snap-ghost", name: "Ghost Project" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.queryByText("Live (should be hidden)")).not.toBeInTheDocument();
    expect(screen.getByText("Ghost Project")).toBeInTheDocument();
  });

  it("shows the New workspace action when query is empty", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("New workspace")).toBeInTheDocument();
  });

  it("shows the New workspace action when query matches", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "new" },
    });
    expect(screen.getByText("New workspace")).toBeInTheDocument();
  });

  it("hides the New workspace action when query does not match", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "zzz" },
    });
    expect(screen.queryByText("New workspace")).not.toBeInTheDocument();
  });

  it("pressing Escape calls onClose", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search workspaces" }), { key: "Escape" });
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("pressing ArrowDown marks the second item as active", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("textbox", { name: "Search workspaces" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("pressing ArrowUp does not go below the first item", () => {
    mockState.workspaces = [makeWorkspace()];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("textbox", { name: "Search workspaces" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    const [first] = screen.getAllByRole("option");
    expect(first).toHaveAttribute("aria-selected", "true");
  });

  it("pressing Enter on a workspace calls onSelectWorkspace and onClose", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Search workspaces" }), { key: "Enter" });
    expect(DEFAULT_PROPS.onSelectWorkspace).toHaveBeenCalledWith("ws-1");
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking the backdrop calls onClose", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const overlay = document.querySelector('[data-slot="dialog-overlay"]') as HTMLElement;
    fireEvent.click(overlay);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking a ghost item calls create with the ghost's data", async () => {
    mockState.workspaces = [];
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude", lastOpenedAt: 1000 })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Ghost Project"));
    });
    expect(mockState.create).toHaveBeenCalledWith({ name: "Ghost Project", folder: "/old", agentId: "claude", remoteHost: undefined });
  });

  it("clicking a ghost item calls open with the created workspace id and closes the palette", async () => {
    mockState.workspaces = [];
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude", lastOpenedAt: 1000 })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Ghost Project"));
    });
    expect(mockState.open).toHaveBeenCalledWith("new-ws-id");
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("does not show deleted board history entries as ghost items (boards cannot be re-created)", () => {
    mockState.workspaces = [];
    mockState.history = [makeSnapshot({ id: "board-ghost", name: "Old Board", type: "board", folder: "" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.queryByText("Old Board")).not.toBeInTheDocument();
  });

  it("shows 'Board' in the subtitle of a board workspace item, not the folder", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "board-1", name: "My Board", type: "board", folder: "/should/not/show" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("My Board")).toBeInTheDocument();
    expect(screen.getByText("Board")).toBeInTheDocument();
    expect(screen.queryByText("/should/not/show")).not.toBeInTheDocument();
  });

  it("shows the Actions group with Open Settings and Show Keyboard Shortcuts", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByText("Open Settings")).toBeInTheDocument();
    expect(screen.getByText("Show Keyboard Shortcuts")).toBeInTheDocument();
  });

  it("clicking Open Settings calls onOpenSettings and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText("Open Settings"));
    expect(DEFAULT_PROPS.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Show Keyboard Shortcuts calls onShowShortcuts and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText("Show Keyboard Shortcuts"));
    expect(DEFAULT_PROPS.onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("filters actions by query (settings query hides other actions)", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "settings" },
    });
    expect(screen.getByText("Open Settings")).toBeInTheDocument();
    expect(screen.queryByText("New workspace")).not.toBeInTheDocument();
    expect(screen.queryByText("Show Keyboard Shortcuts")).not.toBeInTheDocument();
  });

  it("hovering over the New workspace action item marks it active", () => {
    mockState.workspaces = [];
    mockState.history = [];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const option = screen.getByRole("option", { name: /new workspace/i });
    const button = option.querySelector("button") as HTMLElement;
    fireEvent.mouseEnter(button);
    expect(option).toHaveAttribute("aria-selected", "true");
  });

  it("hides session actions when sessionActionsEnabled is false", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled={false} hasFocusedSession />);
    expect(screen.queryByText("New terminal")).not.toBeInTheDocument();
    expect(screen.queryByText("New agent session")).not.toBeInTheDocument();
    expect(screen.queryByText("Split pane right")).not.toBeInTheDocument();
    expect(screen.queryByText("Split pane down")).not.toBeInTheDocument();
    expect(screen.queryByText("Close focused pane")).not.toBeInTheDocument();
  });

  it("shows New terminal and New agent session when sessionActionsEnabled is true", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession={false} />);
    expect(screen.getByText("New terminal")).toBeInTheDocument();
    expect(screen.getByText("New agent session")).toBeInTheDocument();
  });

  it("hides split/close pane actions when there is no focused session", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession={false} />);
    expect(screen.queryByText("Split pane right")).not.toBeInTheDocument();
    expect(screen.queryByText("Split pane down")).not.toBeInTheDocument();
    expect(screen.queryByText("Close focused pane")).not.toBeInTheDocument();
  });

  it("shows split/close pane actions when sessionActionsEnabled and a session is focused", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    expect(screen.getByText("Split pane right")).toBeInTheDocument();
    expect(screen.getByText("Split pane down")).toBeInTheDocument();
    expect(screen.getByText("Close focused pane")).toBeInTheDocument();
  });

  it("clicking New terminal calls onNewTerminalSession and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("New terminal"));
    expect(DEFAULT_PROPS.onNewTerminalSession).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking New agent session calls onNewAgentSession and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("New agent session"));
    expect(DEFAULT_PROPS.onNewAgentSession).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Split pane right calls onSplitHorizontal and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("Split pane right"));
    expect(DEFAULT_PROPS.onSplitHorizontal).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Split pane down calls onSplitVertical and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("Split pane down"));
    expect(DEFAULT_PROPS.onSplitVertical).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Close focused pane calls onCloseFocusedPane and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("Close focused pane"));
    expect(DEFAULT_PROPS.onCloseFocusedPane).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("filters session actions by query", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "split" },
    });
    expect(screen.getByText("Split pane right")).toBeInTheDocument();
    expect(screen.getByText("Split pane down")).toBeInTheDocument();
    expect(screen.queryByText("New terminal")).not.toBeInTheDocument();
    expect(screen.queryByText("Close focused pane")).not.toBeInTheDocument();
  });
});
