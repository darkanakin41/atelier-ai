import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { Workspace, WorkspaceSnapshot } from "@/store/workspaces";

const mockState = vi.hoisted(() => ({
  workspaces: [] as Workspace[],
  layouts: {} as Record<string, unknown>,
  history: [] as WorkspaceSnapshot[],
  create: vi.fn(),
  open: vi.fn(),
  focusSession: vi.fn(),
  jumpToSession: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockState) => unknown) => sel(mockState),
    { getState: () => mockState },
  ),
}));

type MruEntry = {
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  sessionKind: string;
  sessionName?: string;
  agentId: string;
  timestamp: number;
};

const mockMruState = vi.hoisted(() => ({ entries: [] as MruEntry[] }));
vi.mock("@/store/sessionMru", () => ({
  useSessionMru: (sel: (s: typeof mockMruState) => unknown) => sel(mockMruState),
}));

const mockBackendState = vi.hoisted(() => ({
  online: false,
  client: { searchSessionOutput: vi.fn() },
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: typeof mockBackendState) => unknown) => sel(mockBackendState),
}));

const mockPaletteStore = vi.hoisted(() => ({ isOpen: false, setOpen: vi.fn() }));
vi.mock("@/store/commandPalette", () => ({
  useCommandPaletteStore: { getState: () => mockPaletteStore },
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
  mockState.focusSession.mockClear();
  mockState.jumpToSession.mockClear();
  mockMruState.entries = [];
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

  it("shows an accurate empty state message with the query when no results match anywhere", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
      target: { value: "zz" },
    });
    expect(screen.getByText('No matches for "zz"')).toBeInTheDocument();
  });

  it("shows workspace items", () => {
    mockState.workspaces = [makeWorkspace({ name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("shows a Workspaces section header when there are workspace items", () => {
    mockState.workspaces = [makeWorkspace({ name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("Workspaces")).toBeInTheDocument();
  });

  it("does not show a Workspaces section header when there are no workspace items", () => {
    mockState.workspaces = [];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.queryByText("Workspaces")).not.toBeInTheDocument();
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
    expect(screen.getByRole("option", { name: /alpha project/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /beta project/i })).not.toBeInTheDocument();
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
    expect(screen.getByRole("option", { name: /new workspace/i })).toBeInTheDocument();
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

  it("ArrowDown keyboard nav crosses from the workspace group into the ghost group seamlessly", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("textbox", { name: "Search workspaces" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const ghostOption = screen.getByRole("option", { name: /ghost project/i });
    expect(ghostOption).toHaveAttribute("aria-selected", "true");
    expect(ghostOption).toHaveAttribute("data-index", "1");
  });

  it("pressing Enter after ArrowDown into the ghost group activates that ghost item", async () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("textbox", { name: "Search workspaces" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(mockState.create).toHaveBeenCalledWith({ name: "Ghost Project", folder: "/old", agentId: "claude", remoteHost: undefined });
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
    expect(screen.getByRole("option", { name: /open settings/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /new workspace/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /show keyboard shortcuts/i })).not.toBeInTheDocument();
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
    expect(screen.getByRole("option", { name: /split pane right/i })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /split pane down/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /new terminal/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /close focused pane/i })).not.toBeInTheDocument();
  });

  describe("Session output search", () => {
    beforeEach(() => {
      mockBackendState.online = false;
      mockBackendState.client.searchSessionOutput = vi.fn();
    });

    it("shows a disabled hint when the backend is offline", () => {
      mockBackendState.online = false;
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });
      expect(screen.getByText(/configure a backend/i)).toBeInTheDocument();
    });

    it("does not call searchSessionOutput while offline", async () => {
      mockBackendState.online = false;
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(mockBackendState.client.searchSessionOutput).not.toHaveBeenCalled();
    });

    it("shows loading skeleton rows while the debounce timer is pending, then replaces them with results", async () => {
      mockBackendState.online = true;
      let resolveSearch!: (results: unknown[]) => void;
      mockBackendState.client.searchSessionOutput = vi.fn(
        () => new Promise((resolve) => { resolveSearch = resolve; }),
      );
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });

      // Advance past the debounce delay but before the request resolves.
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(document.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);

      await act(async () => { resolveSearch([]); await Promise.resolve(); });
      expect(document.querySelectorAll(".animate-pulse").length).toBe(0);
    });

    it("calls searchSessionOutput (debounced) once 3+ characters are typed while online", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([]);
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "abc" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(mockBackendState.client.searchSessionOutput).toHaveBeenCalledWith("abc");
    });

    it("does not call searchSessionOutput for queries under 3 characters", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([]);
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "ab" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(mockBackendState.client.searchSessionOutput).not.toHaveBeenCalled();
    });

    it("clears previously-shown results when a subsequent search request rejects", async () => {
      mockBackendState.online = true;
      mockState.workspaces = [makeWorkspace({ id: "ws-open", name: "Open Workspace" })];
      mockState.layouts = {
        "ws-open": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "open-sess", kind: "agent", status: "idle" } },
          activeSessionId: "open-sess",
        },
      };
      mockBackendState.client.searchSessionOutput = vi
        .fn()
        .mockResolvedValueOnce([{ sessionId: "open-sess", workspaceId: "ws-open", snippet: "match one" }])
        .mockRejectedValueOnce(new Error("network error"));

      render(<CommandPalette {...DEFAULT_PROPS} />);
      const input = screen.getByRole("textbox", { name: "Search workspaces" });

      fireEvent.change(input, { target: { value: "match" } });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(screen.getByRole("option", { name: /match one/i })).toBeInTheDocument();

      fireEvent.change(input, { target: { value: "other" } });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });

      expect(mockBackendState.client.searchSessionOutput).toHaveBeenCalledWith("other");
      expect(screen.queryByRole("option", { name: /match one/i })).not.toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("clears previously-shown results when a new search starts, before the new ones resolve", async () => {
      mockBackendState.online = true;
      mockState.workspaces = [makeWorkspace({ id: "ws-open", name: "Open Workspace" })];
      mockState.layouts = {
        "ws-open": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "open-sess", kind: "agent", status: "idle" } },
          activeSessionId: "open-sess",
        },
      };
      let resolveSecond!: (results: unknown[]) => void;
      mockBackendState.client.searchSessionOutput = vi
        .fn()
        .mockResolvedValueOnce([{ sessionId: "open-sess", workspaceId: "ws-open", snippet: "match one" }])
        .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

      render(<CommandPalette {...DEFAULT_PROPS} />);
      const input = screen.getByRole("textbox", { name: "Search workspaces" });

      fireEvent.change(input, { target: { value: "match" } });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
      expect(screen.getByRole("option", { name: /match one/i })).toBeInTheDocument();

      // Start a second search: the stale result must be gone during the loading
      // window (skeletons render in its place), not linger in the flat item list.
      fireEvent.change(input, { target: { value: "other" } });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });

      expect(screen.queryByRole("option", { name: /match one/i })).not.toBeInTheDocument();
      expect(document.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);

      await act(async () => { resolveSecond([]); await Promise.resolve(); });
    });

    it("shows a result only when its session has a currently-open pane, and filters out ones that don't", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([
        { sessionId: "open-sess", workspaceId: "ws-open", snippet: "match one" },
        { sessionId: "closed-sess", workspaceId: "ws-open", snippet: "match two" },
      ]);
      mockState.workspaces = [makeWorkspace({ id: "ws-open", name: "Open Workspace" })];
      mockState.layouts = {
        "ws-open": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "open-sess", kind: "agent", status: "idle" } },
          activeSessionId: "open-sess",
        },
      };
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "match" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });

      expect(screen.getByRole("option", { name: /match one/i })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /match two/i })).not.toBeInTheDocument();
    });

    it("clicking a result focuses its pane's workspace and session, then closes", async () => {
      mockBackendState.online = true;
      mockBackendState.client.searchSessionOutput = vi.fn().mockResolvedValue([
        { sessionId: "open-sess", workspaceId: "ws-open", snippet: "match one" },
      ]);
      mockState.workspaces = [makeWorkspace({ id: "ws-open", name: "Open Workspace" })];
      mockState.layouts = {
        "ws-open": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "open-sess", kind: "agent", status: "idle" } },
          activeSessionId: "open-sess",
        },
      };
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "match" },
      });
      await act(async () => { await new Promise((r) => setTimeout(r, 300)); });

      fireEvent.click(screen.getByRole("option", { name: /match one/i }).querySelector("button")!);

      expect(DEFAULT_PROPS.onSelectWorkspace).toHaveBeenCalledWith("ws-open");
      expect(mockState.focusSession).toHaveBeenCalledWith("ws-open", "open-sess");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("Recent sessions (MRU)", () => {
    function makeEntry(overrides: Partial<MruEntry> = {}): MruEntry {
      return {
        workspaceId: "ws-1",
        sessionId: "sess-1",
        workspaceName: "My Project",
        sessionKind: "agent",
        agentId: "claude",
        timestamp: Date.now(),
        ...overrides,
      };
    }

    it("shows a Recent sessions section when the query is empty", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.getByText("Recent sessions")).toBeInTheDocument();
      expect(screen.getByText("Fix the bug")).toBeInTheDocument();
    });

    it("hides the Recent sessions section once a query is typed", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("textbox", { name: "Search workspaces" }), {
        target: { value: "zzz-no-match" },
      });
      expect(screen.queryByText("Recent sessions")).not.toBeInTheDocument();
      expect(screen.queryByText("Fix the bug")).not.toBeInTheDocument();
    });

    it("caps visible entries at 8, sorted most-recent first", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = Array.from({ length: 10 }, (_, i) =>
        makeEntry({ sessionId: `sess-${i}`, sessionName: `Session ${i}`, timestamp: i }),
      );
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.getByText("Session 9")).toBeInTheDocument();
      expect(screen.getByText("Session 2")).toBeInTheDocument();
      expect(screen.queryByText("Session 1")).not.toBeInTheDocument();
      expect(screen.queryByText("Session 0")).not.toBeInTheDocument();
    });

    it("filters out entries whose workspace no longer exists", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-live", name: "Live Project" })];
      mockMruState.entries = [
        makeEntry({ workspaceId: "ws-live", sessionId: "sess-live", sessionName: "Live session" }),
        makeEntry({ workspaceId: "ws-gone", sessionId: "sess-gone", sessionName: "Stale session" }),
      ];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.getByText("Live session")).toBeInTheDocument();
      expect(screen.queryByText("Stale session")).not.toBeInTheDocument();
    });

    it("clicking an MRU item calls jumpToSession and closes the palette", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ workspaceId: "ws-1", sessionId: "sess-1", sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.click(screen.getByText("Fix the bug"));
      expect(mockState.jumpToSession).toHaveBeenCalledWith("ws-1", "sess-1");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });

    it("does not show a Recent sessions section when there are no MRU entries", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.queryByText("Recent sessions")).not.toBeInTheDocument();
    });
  });
});
