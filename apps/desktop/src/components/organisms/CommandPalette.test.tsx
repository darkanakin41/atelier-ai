import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Workspace, WorkspaceSnapshot } from "@/store/workspaces";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useClosedPanes, type ClosedPane } from "@/store/closedPanes";
import { LOGIN_SHELL_HANDOFF } from "@/test/loginShellHandoff";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

const mockState = vi.hoisted(() => ({
  workspaces: [] as Workspace[],
  layouts: {} as Record<string, unknown>,
  history: [] as WorkspaceSnapshot[],
  create: vi.fn(),
  open: vi.fn(),
  focusSession: vi.fn(),
  jumpToSession: vi.fn(),
  togglePin: vi.fn(),
  toggleMute: vi.fn(),
  runScript: vi.fn(),
  openFile: vi.fn(),
  openPreviewPane: vi.fn(),
}));

const mockReopenPane = vi.hoisted(() => vi.fn());
vi.mock("@/lib/closePane", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/closePane")>()),
  reopenPane: mockReopenPane,
}));

const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn().mockResolvedValue("p1"));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockState) => unknown) => sel(mockState),
    { getState: () => mockState },
  ),
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
}));

type Project = { id: string; name: string; host?: string; env?: Record<string, string> };
const mockProjectsState = vi.hoisted(() => ({ projects: [] as Project[] }));
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: typeof mockProjectsState) => unknown) => sel(mockProjectsState),
}));

type RecentFile = { name: string; path: string };
const mockRecentFilesState = vi.hoisted(() => ({ files: {} as Record<string, RecentFile[]> }));
vi.mock("@/store/recentFiles", () => ({
  useRecentFiles: (sel: (s: typeof mockRecentFilesState) => unknown) => sel(mockRecentFilesState),
}));

type FileIndexEntry = { status: "idle" | "loading" | "done"; files: string[] };
const mockFileIndexState = vi.hoisted(() => ({
  entries: {} as Record<string, FileIndexEntry>,
  load: vi.fn(),
}));
vi.mock("@/store/workspaceFileIndex", () => ({
  useWorkspaceFileIndex: (sel: (s: typeof mockFileIndexState) => unknown) => sel(mockFileIndexState),
}));

const mockInvoke = vi.hoisted(() => vi.fn().mockResolvedValue({ package_manager: "npm", scripts: [] }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args) }));

vi.mock("@/lib/exportWorkspace", () => ({ confirmAndExportWorkspace: vi.fn() }));
vi.mock("@/lib/workspacePanelTab", () => ({ revealWorkspacePanelTab: vi.fn() }));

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

const mockPaletteStore = vi.hoisted(() => ({ isOpen: false, setOpen: vi.fn() }));
vi.mock("@/store/commandPalette", () => ({
  useCommandPaletteStore: { getState: () => mockPaletteStore },
}));

const { mockFuzzyMatch } = vi.hoisted(() => ({ mockFuzzyMatch: vi.fn() }));
vi.mock("@/lib/fuzzyMatch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/fuzzyMatch")>();
  mockFuzzyMatch.mockImplementation(actual.fuzzyMatch);
  return { ...actual, fuzzyMatch: mockFuzzyMatch };
});

import { CommandPalette } from "./CommandPalette";
import { registerPaneFocus } from "@/lib/paneFocusRegistry";
import { useAgentAvailability } from "@/store/agentAvailability";

const DEFAULT_PROPS = {
  open: true,
  onClose: vi.fn(),
  onSelectWorkspace: vi.fn(),
  onOpenDashboard: vi.fn(),
  onOpenAttentionQueue: vi.fn(),
  onOpenMachines: vi.fn(),
  onOpenCompare: vi.fn(),
  onFinishWorktree: vi.fn(),
  onOpenUsage: vi.fn(),
  onOpenSettings: vi.fn(),
  onShowShortcuts: vi.fn(),
  onNewWorkspace: vi.fn(),
  sessionActionsEnabled: false,
  hasFocusedSession: false,
  onNewTerminalSession: vi.fn(),
  onNewAgentSession: vi.fn(),
  onSplitHorizontal: vi.fn(),
  onSplitVertical: vi.fn(),
  onSplitHorizontalTerminal: vi.fn(),
  onSplitVerticalTerminal: vi.fn(),
  onCloseFocusedPane: vi.fn(),
  onReorganizeLayout: vi.fn(),
  canReorganizeLayout: true,
  blockedSessionCount: 0,
  onGoToNextBlocked: vi.fn(),
};

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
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
  useAgentAvailability.setState({ availability: {}, checked: false });
  useClosedPanes.setState({ panes: [] });
  mockState.workspaces = [];
  mockState.layouts = {};
  mockState.history = [];
  mockState.create.mockClear().mockResolvedValue("new-ws-id");
  mockState.open.mockClear();
  mockState.focusSession.mockClear();
  mockState.jumpToSession.mockClear();
  mockState.togglePin.mockClear();
  mockState.toggleMute.mockClear();
  mockState.runScript.mockClear();
  mockState.openFile.mockClear();
  mockState.openPreviewPane.mockClear();
  mockMruState.entries = [];
  mockFindOrCreateProjectByFolder.mockClear().mockResolvedValue("p1");
  mockProjectsState.projects = [];
  toastError.mockClear();
  mockRecentFilesState.files = {};
  mockFileIndexState.entries = {};
  mockFileIndexState.load.mockClear();
  mockInvoke.mockClear().mockResolvedValue({ package_manager: "npm", scripts: [] });
  DEFAULT_PROPS.onClose.mockClear();
  DEFAULT_PROPS.onSelectWorkspace.mockClear();
  DEFAULT_PROPS.onOpenDashboard.mockClear();
  DEFAULT_PROPS.onOpenAttentionQueue.mockClear();
  DEFAULT_PROPS.onOpenMachines.mockClear();
  DEFAULT_PROPS.onOpenCompare.mockClear();
  DEFAULT_PROPS.onOpenUsage.mockClear();
  DEFAULT_PROPS.onOpenSettings.mockClear();
  DEFAULT_PROPS.onShowShortcuts.mockClear();
  DEFAULT_PROPS.onNewWorkspace.mockClear();
  DEFAULT_PROPS.onNewTerminalSession.mockClear();
  DEFAULT_PROPS.onNewAgentSession.mockClear();
  DEFAULT_PROPS.onSplitHorizontal.mockClear();
  DEFAULT_PROPS.onSplitVertical.mockClear();
  DEFAULT_PROPS.onSplitHorizontalTerminal.mockClear();
  DEFAULT_PROPS.onSplitVerticalTerminal.mockClear();
  DEFAULT_PROPS.onCloseFocusedPane.mockClear();
  DEFAULT_PROPS.onReorganizeLayout.mockClear();
  DEFAULT_PROPS.onGoToNextBlocked.mockClear();
  // jsdom stubs
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
  global.requestAnimationFrame = (cb) => { cb(0); return 0; };
});

describe("CommandPalette", () => {
  it("renders nothing when closed", () => {
    render(<CommandPalette {...DEFAULT_PROPS} open={false} />);
    expect(screen.queryByRole("combobox", { name: "Search commands, workspaces, files, and actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  describe("once closed after a file search", () => {
    const ws = makeWorkspace({ id: "ws-1", folder: "/repo" });
    const searchFiles = () => {
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["src/alpha.ts", "src/beta.ts"] } };
      const view = render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} initialQuery="/alpha" />);
      expect(screen.getByRole("combobox")).toHaveValue("/alpha");
      return view;
    };

    it("does no scoring when a re-render arrives", () => {
      const { rerender } = searchFiles();
      rerender(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} open={false} />);
      mockFuzzyMatch.mockClear();
      rerender(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} open={false} blockedSessionCount={1} />);
      expect(mockFuzzyMatch).not.toHaveBeenCalled();
    });

    it("does not score the file index again on the render that closes it", () => {
      const { rerender } = searchFiles();
      mockFuzzyMatch.mockClear();
      rerender(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} open={false} />);
      expect(mockFuzzyMatch.mock.calls.filter(([text]) => String(text).includes("alpha.ts"))).toEqual([]);
    });
  });

  it("renders the search input when open", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" })).toBeInTheDocument();
  });

  it("seeds the query from initialQuery when it opens (e.g. Ctrl+P dropping into files mode)", async () => {
    const ws = makeWorkspace({ id: "ws-1" });
    mockRecentFilesState.files = { "ws-1": [{ name: "index.ts", path: "/p/index.ts" }] };
    await act(async () => {
      render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} initialQuery="/" />);
    });
    expect(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" })).toHaveValue("/");
    expect(screen.getByText("index.ts")).toBeInTheDocument();
  });

  it("defaults to an empty query when initialQuery is not given", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" })).toHaveValue("");
  });

  it("wires the input as a combobox controlling the results listbox", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", "command-palette-list");
    expect(input).toHaveAttribute("aria-autocomplete", "list");
    expect(screen.getByRole("listbox")).toHaveAttribute("id", "command-palette-list");
  });

  it("previews the selected row when showPreview is enabled", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} showPreview />);
    expect(screen.getByRole("complementary", { name: "Selection details" })).toBeInTheDocument();
  });

  it("draws the focus ring on the input wrapper, not the borderless input itself", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    expect(input.parentElement).toHaveClass("focus-ring");
    expect(input).not.toHaveClass("focus-ring");
  });

  it("keeps result option buttons out of the Tab order", async () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    input.focus();
    const optionButtons = screen.getAllByRole("option").map((o) => o.querySelector("button") as HTMLElement);
    expect(optionButtons.length).toBeGreaterThan(0);
    for (const button of optionButtons) expect(button).toHaveAttribute("tabindex", "-1");
    await userEvent.tab();
    for (const button of optionButtons) expect(button).not.toHaveFocus();
  });

  it("sets aria-activedescendant to the active option's id and updates it on ArrowDown", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    expect(input).toHaveAttribute("aria-activedescendant", "cp-opt-0");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", "cp-opt-1");
    const options = screen.getAllByRole("option");
    expect(options[1]).toHaveAttribute("id", "cp-opt-1");
  });

  it("marks section headers as presentation so they are not exposed as listbox children", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const header = screen.getByText("Workspaces").closest("li");
    expect(header).toHaveAttribute("role", "presentation");
  });

  it("renders the palette content in a focus-trapping dialog", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows an accurate empty state message with the query when no results match anywhere", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "zz" },
    });
    expect(screen.getByText('No matches for "zz"')).toBeInTheDocument();
    expect(screen.getByText("Try a different search, or clear it.")).toBeInTheDocument();
  });

  it("offers a Clear search action in the empty state, which resets the query and refocuses the input", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "zz" } });
    fireEvent.click(screen.getByText("Clear search"));
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("shows a category-specific empty-state message inside a prefix mode", () => {
    mockState.workspaces = [];
    render(<CommandPalette {...DEFAULT_PROPS} onOpenProject={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "#zz" },
    });
    expect(screen.getByText('No matches for "#zz"')).toBeInTheDocument();
    expect(screen.getByText("Nothing in this category — clear the search to see everything.")).toBeInTheDocument();
  });

  it("shows a workspace-needed empty-state message for the ! scripts prefix without an active workspace", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "!" },
    });
    expect(screen.getByText('No matches for "!"')).toBeInTheDocument();
    expect(screen.getByText("This category needs an open workspace.")).toBeInTheDocument();
  });

  it("shows a legend of the prefix modes, always available even without a query", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const legend = within(screen.getByRole("group", { name: "Search prefixes" }));
    expect(legend.getByText("Actions")).toBeInTheDocument();
    expect(legend.getByText("Projects")).toBeInTheDocument();
    expect(legend.getByText("Files")).toBeInTheDocument();
    expect(legend.getByText("Scripts")).toBeInTheDocument();
  });

  it("renders as a wide desktop command surface", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const content = screen.getByRole("dialog");
    expect(content).toHaveClass("w-full", "max-w-[52rem]", "rounded-xl", "bg-popover");
    expect(content).not.toHaveClass("max-w-lg");
  });

  it("shows the keyboard-hint footer with the live result count", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("↑↓ navigate · ↵ open · esc close").parentElement).toHaveClass("text-micro", "font-mono");
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "alpha" } });
    expect(screen.getByText("1 result")).toBeInTheDocument();
  });

  it("seeds the query with a prefix when a legend entry is clicked and refocuses the input", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    const legend = within(screen.getByRole("group", { name: "Search prefixes" }));
    fireEvent.click(legend.getByRole("button", { name: /Projects/ }));
    expect(input).toHaveValue("#");
    expect(input).toHaveFocus();
  });

  it("replaces an existing prefix while preserving the rest of the query", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "/src" } });
    const legend = within(screen.getByRole("group", { name: "Search prefixes" }));
    fireEvent.click(legend.getByRole("button", { name: /Actions/ }));
    expect(input).toHaveValue(">src");
  });

  it("leaves the query alone when clicking a disabled workspace-scoped legend entry", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "app" } });
    const legend = within(screen.getByRole("group", { name: "Search prefixes" }));
    fireEvent.click(legend.getByRole("button", { name: /Files/ }));
    expect(input).toHaveValue("app");
  });

  it("collapses the combobox and clears aria-activedescendant when there are no results", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "zz" } });
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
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
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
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
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "frontend" },
    });
    expect(screen.getByText("App")).toBeInTheDocument();
    expect(screen.queryByText("API")).not.toBeInTheDocument();
  });

  it("finds a workspace by a fuzzy abbreviation that isn't a literal substring", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "claude-server" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "clsrv" },
    });
    expect(screen.getByRole("option", { name: /claude-server/i })).toBeInTheDocument();
  });

  it("ranks a higher-scoring name match above a lower-scoring one", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Zetapp", folder: "/home/user/zetapp" }),
      makeWorkspace({ id: "ws-2", name: "App", folder: "/home/user/app" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "app" },
    });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("App");
  });

  it("does not highlight the name when only the folder matched", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "App", folder: "/home/user/frontend" })];
    const { container } = render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "frontend" },
    });
    expect(screen.getByText("App")).toBeInTheDocument();
    expect(container.querySelector("span[style*='primary']")).not.toBeInTheDocument();
  });

  it("treats a whitespace-only query the same as an empty one", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "   " },
    });
    expect(screen.getByText("Alpha")).toBeInTheDocument();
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

  it("shows the Home action when query is empty", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(screen.getByText("Home")).toBeInTheDocument();
  });

  it("shows the Home action when query matches", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "home" },
    });
    expect(screen.getByRole("option", { name: /^Home/ })).toBeInTheDocument();
  });

  it("hides the Home action when query does not match", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "zzz" },
    });
    expect(screen.queryByText("Home")).not.toBeInTheDocument();
  });

  it("shows the Machines action and calls onOpenMachines when selected", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText("Machines"));
    expect(DEFAULT_PROPS.onOpenMachines).toHaveBeenCalledTimes(1);
  });

  it("shows the Compare workspaces action and calls onOpenCompare", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText("Compare workspaces"));
    expect(DEFAULT_PROPS.onOpenCompare).toHaveBeenCalledTimes(1);
  });

  it("shows the Usage action and calls onOpenUsage when selected", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText("Usage"));
    expect(DEFAULT_PROPS.onOpenUsage).toHaveBeenCalledTimes(1);
  });

  it("offers a single New workspace action (the dialog), even with an active workspace", () => {
    render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={makeWorkspace({ projectId: "proj-1" })} onOpenProject={vi.fn()} />);
    expect(screen.getAllByText(/^New workspace/)).toHaveLength(1);
  });

  it("pressing Escape calls onClose", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), { key: "Escape" });
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("pressing ArrowDown marks the second item as active", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("ArrowDown keyboard nav crosses from the workspace group into the ghost group seamlessly", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const ghostOption = screen.getByRole("option", { name: /ghost project/i });
    expect(ghostOption).toHaveAttribute("aria-selected", "true");
    expect(ghostOption).toHaveAttribute("data-index", "1");
  });

  it("pressing Enter after ArrowDown into the ghost group activates that ghost item", async () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "Alpha" })];
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(mockState.create).toHaveBeenCalledWith({ name: "Ghost Project", folder: "/old", agentId: "claude", remoteHost: undefined, projectId: "p1" });
  });

  it("pressing ArrowUp from the first item wraps around to the last item", () => {
    mockState.workspaces = [makeWorkspace()];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[options.length - 1]).toHaveAttribute("aria-selected", "true");
  });

  it("pressing ArrowDown from the last item wraps around to the first item", () => {
    mockState.workspaces = [makeWorkspace()];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    const options = screen.getAllByRole("option");
    for (let i = 0; i < options.length - 1; i++) {
      fireEvent.keyDown(input, { key: "ArrowDown" });
    }
    expect(screen.getAllByRole("option")[options.length - 1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  });

  it("Ctrl+N/Ctrl+P move the selection like ArrowDown/ArrowUp", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "n", ctrlKey: true });
    let options = screen.getAllByRole("option");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "p", ctrlKey: true });
    options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
  });

  it("Home jumps to the first item and End jumps to the last item", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "End" });
    let options = screen.getAllByRole("option");
    expect(options[options.length - 1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Home" });
    options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
  });

  it("does not claim Home/End for list-jump while a query is typed, so caret editing keeps working", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha Project" }),
      makeWorkspace({ id: "ws-2", name: "Beta Project" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "project" } });
    fireEvent.keyDown(input, { key: "End" });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[options.length - 1]).toHaveAttribute("aria-selected", "false");
  });

  it("pressing Ctrl+K while the palette is open closes it", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), { key: "k", ctrlKey: true });
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("pressing Ctrl+Shift+P while the palette is open closes it", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), { key: "P", ctrlKey: true, shiftKey: true });
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("pressing Enter on a workspace calls onSelectWorkspace and onClose", () => {
    mockState.workspaces = [makeWorkspace({ id: "ws-1" })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), { key: "Enter" });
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
    expect(mockState.create).toHaveBeenCalledWith({ name: "Ghost Project", folder: "/old", agentId: "claude", remoteHost: undefined, projectId: "p1" });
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

  it("recreates a ghost directly into its own project without a folder lookup when that project still exists", async () => {
    mockState.workspaces = [];
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    mockState.history = [
      makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude", projectId: "p1", lastOpenedAt: 1000 }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Ghost Project"));
    });
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(mockState.create).toHaveBeenCalledWith({ name: "Ghost Project", folder: "/old", agentId: "claude", remoteHost: undefined, projectId: "p1" });
  });

  it("falls back to folder resolution when a ghost's projectId no longer matches a live project", async () => {
    mockState.workspaces = [];
    mockProjectsState.projects = [{ id: "p2", name: "Other" }];
    mockState.history = [
      makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude", projectId: "p1", lastOpenedAt: 1000 }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Ghost Project"));
    });
    expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/old", "claude", undefined);
    expect(mockState.create).toHaveBeenCalledWith({ name: "Ghost Project", folder: "/old", agentId: "claude", remoteHost: undefined, projectId: "p1" });
  });

  it("logs and toasts, without opening or closing, when recreating a ghost fails", async () => {
    const err = new Error("boom");
    mockState.workspaces = [];
    mockState.create.mockRejectedValueOnce(err);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    mockState.history = [makeSnapshot({ id: "ghost-1", name: "Ghost Project", folder: "/old", agentId: "claude", lastOpenedAt: 1000 })];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    await act(async () => {
      fireEvent.click(screen.getByText("Ghost Project"));
    });
    expect(toastError).toHaveBeenCalledWith("Couldn't reopen that workspace");
    expect(consoleError).toHaveBeenCalledWith("Could not reopen workspace from history", err);
    expect(mockState.open).not.toHaveBeenCalled();
    expect(DEFAULT_PROPS.onClose).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("shows the Actions group with Open Settings and Show Keyboard Shortcuts", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    expect(within(screen.getByRole("listbox")).getByText("Actions")).toBeInTheDocument();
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

  it("clicking New workspace calls onNewWorkspace and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByText("New workspace…"));
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("always shows the go-to-next-blocked action, even when nothing needs you", () => {
    render(<CommandPalette {...DEFAULT_PROPS} blockedSessionCount={0} />);
    expect(screen.getByText("Go to next agent that needs you")).toBeInTheDocument();
  });

  it("ranks the go-to-next-blocked action first when something needs you", () => {
    render(<CommandPalette {...DEFAULT_PROPS} blockedSessionCount={2} />);
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Open Attention Queue");
    expect(options[1]).toHaveTextContent("Go to next agent that needs you");
  });

  it("places the go-to-next-blocked action last among actions when nothing needs you", () => {
    render(<CommandPalette {...DEFAULT_PROPS} blockedSessionCount={0} />);
    const options = screen.getAllByRole("option");
    expect(options[options.length - 1]).toHaveTextContent("Go to next agent that needs you");
  });

  it("stays reachable under the > actions prefix when something needs you", () => {
    render(<CommandPalette {...DEFAULT_PROPS} blockedSessionCount={1} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: ">needs" },
    });
    expect(screen.getByRole("option", { name: /go to next agent that needs you/i })).toBeInTheDocument();
  });

  it("clicking Go to next agent that needs you calls onGoToNextBlocked and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} blockedSessionCount={1} />);
    fireEvent.click(screen.getByText("Go to next agent that needs you"));
    expect(DEFAULT_PROPS.onGoToNextBlocked).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("filters actions by query (settings query hides other actions)", () => {
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "settings" },
    });
    expect(screen.getByRole("option", { name: /open settings/i })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /dashboard/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /show keyboard shortcuts/i })).not.toBeInTheDocument();
  });

  it("hovering over the Home action item marks it active, after a real mousemove", () => {
    mockState.workspaces = [];
    mockState.history = [];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.mouseMove(window);
    const option = screen.getByRole("option", { name: /^Home/ });
    const button = option.querySelector("button") as HTMLElement;
    fireEvent.mouseEnter(button);
    expect(option).toHaveAttribute("aria-selected", "true");
  });

  it("ignores a hover-driven mouseEnter until a real mousemove is observed (a stationary cursor must not steal the selection on re-render/scroll)", () => {
    mockState.workspaces = [];
    mockState.history = [];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    const option = screen.getByRole("option", { name: /^Home/ });
    const button = option.querySelector("button") as HTMLElement;
    fireEvent.mouseEnter(button);
    expect(option).toHaveAttribute("aria-selected", "false");
  });

  it("re-suppresses hover-driven selection after keyboard nav until the next real mousemove", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha" }),
      makeWorkspace({ id: "ws-2", name: "Beta" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.mouseMove(window);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const options = screen.getAllByRole("option");
    const firstButton = options[0].querySelector("button") as HTMLElement;
    fireEvent.mouseEnter(firstButton);
    expect(options[0]).toHaveAttribute("aria-selected", "false");
    expect(options[1]).toHaveAttribute("aria-selected", "true");
  });

  it("re-suppresses hover-driven selection after the query changes (typing narrows the results under a stationary cursor)", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "Alpha Project" }),
      makeWorkspace({ id: "ws-2", name: "Beta Project" }),
    ];
    render(<CommandPalette {...DEFAULT_PROPS} />);
    fireEvent.mouseMove(window);
    const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
    fireEvent.change(input, { target: { value: "project" } });
    const options = screen.getAllByRole("option");
    // Typing re-suppresses hover, so a stationary cursor now sitting over the
    // second row (which only exists post-filter) must not steal the
    // selection from the query-change reset's own default (the first row).
    const secondButton = options[1].querySelector("button") as HTMLElement;
    fireEvent.mouseEnter(secondButton);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveAttribute("aria-selected", "false");
  });

  it("hides session actions when sessionActionsEnabled is false", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled={false} hasFocusedSession />);
    expect(screen.queryByText("New terminal")).not.toBeInTheDocument();
    expect(screen.queryByText("New Claude Code session")).not.toBeInTheDocument();
    expect(screen.queryByText("Split pane right")).not.toBeInTheDocument();
    expect(screen.queryByText("Split pane down")).not.toBeInTheDocument();
    expect(screen.queryByText("Close pane")).not.toBeInTheDocument();
  });

  it("shows New terminal and one New <agent> session per installed agent when sessionActionsEnabled is true", () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: true, codex: false, pi: false }, checked: true });
    render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={makeWorkspace()} sessionActionsEnabled hasFocusedSession={false} />);
    expect(screen.getByText("New terminal")).toBeInTheDocument();
    expect(screen.getByText("New Claude Code session")).toBeInTheDocument();
    expect(screen.getByText("New OpenCode session")).toBeInTheDocument();
    expect(screen.queryByText("New Codex session")).not.toBeInTheDocument();
  });

  it("hides split/close pane actions when there is no focused session", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession={false} />);
    expect(screen.queryByText("Split pane right")).not.toBeInTheDocument();
    expect(screen.queryByText("Split pane down")).not.toBeInTheDocument();
    expect(screen.queryByText("Close pane")).not.toBeInTheDocument();
  });

  it("shows split/close pane actions when sessionActionsEnabled and a session is focused", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    expect(screen.getByText("Split pane right")).toBeInTheDocument();
    expect(screen.getByText("Split pane down")).toBeInTheDocument();
    expect(screen.getByText("Close pane")).toBeInTheDocument();
  });

  it("clicking New terminal calls onNewTerminalSession and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("New terminal"));
    expect(DEFAULT_PROPS.onNewTerminalSession).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking a New <agent> session action opens that agent in the active workspace and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={makeWorkspace()} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("New OpenCode session"));
    expect(DEFAULT_PROPS.onNewAgentSession).toHaveBeenCalledWith("opencode");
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

  it("clicking Split pane right as terminal calls onSplitHorizontalTerminal and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("Split pane right as terminal"));
    expect(DEFAULT_PROPS.onSplitHorizontalTerminal).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onSplitHorizontal).not.toHaveBeenCalled();
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Split pane down as terminal calls onSplitVerticalTerminal and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("Split pane down as terminal"));
    expect(DEFAULT_PROPS.onSplitVerticalTerminal).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Close pane calls onCloseFocusedPane and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("Close pane"));
    expect(DEFAULT_PROPS.onCloseFocusedPane).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("clicking Reorganize panes calls onReorganizeLayout and closes", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession={false} />);
    fireEvent.click(screen.getByText("Reorganize panes"));
    expect(DEFAULT_PROPS.onReorganizeLayout).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("hides Reorganize panes when canReorganizeLayout is false", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession canReorganizeLayout={false} />);
    expect(screen.queryByText("Reorganize panes")).not.toBeInTheDocument();
    expect(screen.getByText("Close pane")).toBeInTheDocument();
  });

  it("closes the palette before invoking the selected action, so an action that opens its own dialog doesn't race the palette's close", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.click(screen.getByText("New Claude Code session"));
    expect(DEFAULT_PROPS.onClose.mock.invocationCallOrder[0]).toBeLessThan(
      DEFAULT_PROPS.onNewAgentSession.mock.invocationCallOrder[0],
    );
  });

  it("filters session actions by query", () => {
    render(<CommandPalette {...DEFAULT_PROPS} sessionActionsEnabled hasFocusedSession />);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: "split" },
    });
    expect(screen.getAllByRole("option", { name: /split pane right/i })).toHaveLength(2);
    expect(screen.getAllByRole("option", { name: /split pane down/i })).toHaveLength(2);
    expect(screen.queryByRole("option", { name: /new terminal/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /close focused pane/i })).not.toBeInTheDocument();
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

    it("renders recent sessions before workspaces when the query is empty", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      const options = screen.getAllByRole("option");
      expect(options[0]).toHaveTextContent("Fix the bug");
    });

    it("hides the Recent sessions section when the query matches no entry", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "zzz-no-match" },
      });
      expect(screen.queryByText("Recent sessions")).not.toBeInTheDocument();
      expect(screen.queryByText("Fix the bug")).not.toBeInTheDocument();
    });

    it("keeps a matching session visible when a query is typed", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "fix" },
      });
      // The matched "Fix" is wrapped in its own highlight span, so the full
      // name is split across nodes — match on the row's combined text instead.
      expect(screen.getByText((_, el) => el?.textContent === "Fix the bug" && el?.tagName === "SPAN")).toBeInTheDocument();
    });

    it("matches an MRU entry by workspace name", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug", workspaceName: "My Project" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "my project" },
      });
      expect(screen.getByText("Fix the bug")).toBeInTheDocument();
    });

    it("ranks a session-name match ahead of a merely workspace-name-matching MRU entry, even when the latter is more recent", () => {
      // The row that wins the cross-group comparison (mruTopScore) must also
      // be the row actually rendered first within the MRU group — otherwise
      // a workspace-name-only match can win on recency (the score tiebreak)
      // while the row that earned the group's rank sits behind it.
      mockState.workspaces = [
        makeWorkspace({ id: "ws-1", name: "My Project" }),
        makeWorkspace({ id: "ws-2", name: "Other" }),
      ];
      mockMruState.entries = [
        makeEntry({ workspaceId: "ws-1", sessionId: "s-a", workspaceName: "My Project", sessionName: "Fix the bug", timestamp: 5000 }),
        makeEntry({ workspaceId: "ws-2", sessionId: "s-b", workspaceName: "Other", sessionName: "My Project", timestamp: 1000 }),
      ];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "my project" },
      });
      const options = screen.getAllByRole("option");
      expect(options[0]).toHaveTextContent("Other");
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), { key: "Enter" });
      expect(mockState.jumpToSession).toHaveBeenCalledWith("ws-2", "s-b");
    });

    it("ranks the exactly-matching workspace ahead of one of its own sessions matched only by workspace name", () => {
      // A workspace-name match alone can't win the cross-group ranking contest —
      // it always ties the workspace's own name match on the same query, and a
      // session should never out-rank the exact workspace it belongs to.
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ workspaceId: "ws-1", workspaceName: "My Project", sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "my project" },
      });
      const options = screen.getAllByRole("option");
      expect(options[0]).toHaveTextContent("My Project");
    });

    it("does not let an MRU entry outside the visible 8 drive the cross-group ranking", () => {
      // mruTopScore must be computed from (and consistent with) the rows
      // actually rendered — an entry sliced off past MRU_VISIBLE_LIMIT can't
      // be the reason the MRU group out-ranks (or ties) the workspace group.
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [
        ...Array.from({ length: 8 }, (_, i) =>
          makeEntry({ workspaceId: "ws-1", sessionId: `filler-${i}`, workspaceName: "Other", sessionName: `Filler ${i}`, timestamp: 9000 + i }),
        ),
        makeEntry({ workspaceId: "ws-1", sessionId: "s-old", workspaceName: "My Project", sessionName: "My Project", timestamp: 1 }),
      ];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "my project" },
      });
      // Only s-old's row can contain "My Project" text (fillers show "Filler N" /
      // "Other"), so this genuinely proves the sliced-off filler didn't win the lead.
      const options = screen.getAllByRole("option");
      expect(options[0]).toHaveTextContent("My Project");
      expect(screen.queryByText("Filler 0")).not.toBeInTheDocument();
    });

    it("ranks a strongly-matching workspace ahead of a weakly-matching MRU entry", () => {
      mockState.workspaces = [
        makeWorkspace({ id: "ws-1", name: "Deploy Pipeline" }),
        makeWorkspace({ id: "ws-2", name: "Random" }),
      ];
      mockMruState.entries = [
        makeEntry({ workspaceId: "ws-2", workspaceName: "Random", sessionName: "xdxexpxlxoxyx" }),
      ];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "deploy" },
      });
      const options = screen.getAllByRole("option");
      expect(options[0]).toHaveTextContent("Deploy Pipeline");
    });

    it("ranks a strongly-matching MRU session name ahead of a weakly-matching workspace", () => {
      mockState.workspaces = [
        makeWorkspace({ id: "ws-1", name: "Something Else" }),
        makeWorkspace({ id: "ws-2", name: "xdxexpxlxoxyx" }),
      ];
      mockMruState.entries = [
        makeEntry({ workspaceId: "ws-1", workspaceName: "Something Else", sessionName: "Deploy Pipeline" }),
      ];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "deploy" },
      });
      const options = screen.getAllByRole("option");
      expect(options[0]).toHaveTextContent("Deploy Pipeline");
    });

    it("keeps recent sessions ahead of workspaces on ArrowDown/Enter keyboard nav when both are present", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      const input = screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" });
      fireEvent.keyDown(input, { key: "ArrowDown" });
      const options = screen.getAllByRole("option");
      expect(options[1]).toHaveAttribute("data-index", "1");
      expect(options[1]).toHaveAttribute("aria-selected", "true");
      expect(options[1]).toHaveTextContent("My Project");
      fireEvent.keyDown(input, { key: "Enter" });
      expect(DEFAULT_PROPS.onSelectWorkspace).toHaveBeenCalledWith("ws-1");
    });

    it.each(["blocked", "needs you"])("matches an MRU entry by its live status keyword (%s)", (query) => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockState.layouts = {
        "ws-1": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "sess-1", kind: "agent", status: "blocked", name: "Fix the bug" } },
        },
      };
      mockMruState.entries = [makeEntry({ workspaceId: "ws-1", sessionId: "sess-1", sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: query },
      });
      expect(screen.getByText("Fix the bug")).toBeInTheDocument();
    });

    it("does not match a status query that is a substring but not a prefix", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockState.layouts = {
        "ws-1": {
          root: { id: "leaf-1", type: "leaf", session: { sessionId: "sess-1", kind: "agent", status: "blocked", name: "Fix the bug" } },
        },
      };
      mockMruState.entries = [makeEntry({ workspaceId: "ws-1", sessionId: "sess-1", sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "locked" },
      });
      expect(screen.queryByText("Fix the bug")).not.toBeInTheDocument();
    });

    it("does not match a status query against an entry with no live leaf", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockState.layouts = {};
      mockMruState.entries = [makeEntry({ workspaceId: "ws-1", sessionId: "sess-1", sessionName: "Fix the bug" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "blocked" },
      });
      expect(screen.queryByText("Fix the bug")).not.toBeInTheDocument();
    });

    it("matches an MRU entry by its session-kind label when no session name is set", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "My Project" })];
      mockMruState.entries = [makeEntry({ sessionKind: "terminal", sessionName: undefined })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "terminal" },
      });
      expect(screen.getByText("Terminal")).toBeInTheDocument();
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

  describe("Live sessions", () => {
    const search = (value: string) =>
      fireEvent.change(screen.getByRole("combobox"), { target: { value } });
    const leaf = (sessionId: string, name: string, status = "idle") => ({
      root: { id: `leaf-${sessionId}`, type: "leaf", session: { sessionId, kind: "agent", status, name } },
      activeSessionId: sessionId,
    });

    beforeEach(() => {
      mockState.workspaces = [
        makeWorkspace({ id: "ws-1", name: "Alpha" }),
        makeWorkspace({ id: "ws-2", name: "Beta" }),
        makeWorkspace({ id: "ws-3", name: "Gamma" }),
      ];
      mockState.layouts = {
        "ws-1": leaf("s1", "Write the docs", "done"),
        "ws-2": leaf("s2", "Fix flaky checkout e2e", "blocked"),
      };
    });

    it("finds a session of another workspace by part of its title, with its status", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      search("flaky");
      const options = screen.getAllByRole("option");
      expect(options).toHaveLength(1);
      expect(options[0]).toHaveTextContent("Fix flaky checkout e2e");
      expect(within(options[0]).getByRole("img", { name: "Needs you" })).toBeInTheDocument();
      fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
      expect(mockState.jumpToSession).toHaveBeenCalledExactlyOnceWith("ws-2", "s2");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledOnce();
    });

    it("lists every match, past the limit of the recent sessions", () => {
      mockState.layouts = Object.fromEntries(
        Array.from({ length: 12 }, (_, i) => {
          mockState.workspaces.push(makeWorkspace({ id: `many-${i}`, name: "Many" }));
          return [`many-${i}`, leaf(`m${i}`, `flaky ${i}`)];
        }),
      );
      render(<CommandPalette {...DEFAULT_PROPS} />);
      search("flaky");
      expect(screen.getAllByRole("option")).toHaveLength(12);
      expect(screen.getByText("Sessions")).toBeInTheDocument();
    });

    it("keeps to the recent sessions until something is typed", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.queryByText("Recent sessions")).not.toBeInTheDocument();
      expect(screen.queryByText("Fix flaky checkout e2e")).not.toBeInTheDocument();
    });

    it("gives each workspace the status of its sessions", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      const statusOf = (name: string) =>
        within(screen.getByRole("option", { name: new RegExp(name) })).getByRole("img").getAttribute("data-status");
      expect(["Alpha", "Beta", "Gamma"].map(statusOf)).toEqual(["done", "blocked", "idle"]);
    });

    it("focuses the pane of the chosen session once the palette has closed", async () => {
      const focusPane = vi.fn();
      const unregister = registerPaneFocus("s1", focusPane);
      const { rerender } = render(<CommandPalette {...DEFAULT_PROPS} />);
      search("write");
      fireEvent.click(screen.getByRole("option").querySelector("button")!);
      expect(focusPane).not.toHaveBeenCalled();
      rerender(<CommandPalette {...DEFAULT_PROPS} open={false} />);
      await waitFor(() => expect(focusPane).toHaveBeenCalledOnce());

      rerender(<CommandPalette {...DEFAULT_PROPS} />);
      rerender(<CommandPalette {...DEFAULT_PROPS} open={false} />);
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
      expect(focusPane).toHaveBeenCalledOnce();
      unregister();
    });
  });

  describe("Projects", () => {
    it("does not show a Projects section when onOpenProject is not provided", () => {
      mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(within(screen.getByRole("listbox")).queryByText("Projects")).not.toBeInTheDocument();
    });

    it("shows a Projects section with each project when onOpenProject is provided", () => {
      mockProjectsState.projects = [{ id: "p1", name: "Atelier" }, { id: "p2", name: "Other" }];
      render(<CommandPalette {...DEFAULT_PROPS} onOpenProject={vi.fn()} />);
      expect(within(screen.getByRole("listbox")).getByText("Projects")).toBeInTheDocument();
      expect(screen.getByText("Atelier")).toBeInTheDocument();
      expect(screen.getByText("Other")).toBeInTheDocument();
    });

    it("clicking a project calls onOpenProject with its id and closes", () => {
      mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
      const onOpenProject = vi.fn();
      render(<CommandPalette {...DEFAULT_PROPS} onOpenProject={onOpenProject} />);
      fireEvent.click(screen.getByText("Atelier"));
      expect(onOpenProject).toHaveBeenCalledWith("p1");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });

    it("with the # prefix, shows only matching projects and no other sections", () => {
      mockState.workspaces = [makeWorkspace({ name: "Alpha" })];
      mockProjectsState.projects = [{ id: "p1", name: "Frontend" }, { id: "p2", name: "Backend" }];
      render(<CommandPalette {...DEFAULT_PROPS} onOpenProject={vi.fn()} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "#front" },
      });
      expect(screen.getByRole("option", { name: /frontend/i })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /backend/i })).not.toBeInTheDocument();
      expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
      expect(within(screen.getByRole("listbox")).queryByText("Actions")).not.toBeInTheDocument();
    });
  });

  describe("Settings deep-links", () => {
    it("shows a Settings action per settings tab", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.getByText("Settings: Notifications")).toBeInTheDocument();
      expect(screen.getByText("Settings: Keyboard")).toBeInTheDocument();
      expect(screen.queryByText("Settings: Machines")).not.toBeInTheDocument();
    });

    it("clicking a settings deep-link calls onOpenSettings with that tab id and closes", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.click(screen.getByText("Settings: Notifications"));
      expect(DEFAULT_PROPS.onOpenSettings).toHaveBeenCalledWith("notifications");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });

    it("with the > prefix, shows only actions and no workspaces/projects", () => {
      mockState.workspaces = [makeWorkspace({ name: "Alpha" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: ">notifications" },
      });
      expect(screen.getByRole("option", { name: /settings: notifications/i })).toBeInTheDocument();
      expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    });
  });

  describe("Contextual workspace actions", () => {
    it("does not show pin/mute/export/preview actions without an active workspace", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      expect(screen.queryByText("Pin workspace")).not.toBeInTheDocument();
      expect(screen.queryByText("Mute notifications")).not.toBeInTheDocument();
      expect(screen.queryByText("Export workspace…")).not.toBeInTheDocument();
      expect(screen.queryByText("Open browser pane")).not.toBeInTheDocument();
    });

    it("shows Pin workspace when the active workspace is not pinned, and toggles it on click", async () => {
      const ws = makeWorkspace({ id: "ws-1", pinned: false });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      fireEvent.click(screen.getByText("Pin workspace"));
      expect(mockState.togglePin).toHaveBeenCalledWith("ws-1");
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });

    it("shows Unpin workspace when the active workspace is pinned", async () => {
      const ws = makeWorkspace({ id: "ws-1", pinned: true });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      expect(screen.getByText("Unpin workspace")).toBeInTheDocument();
    });

    it("toggles mute for the active workspace", async () => {
      const ws = makeWorkspace({ id: "ws-1", muted: false });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      fireEvent.click(screen.getByText("Mute notifications"));
      expect(mockState.toggleMute).toHaveBeenCalledWith("ws-1");
    });

    it("wires the export action to confirmAndExportWorkspace, passing the confirm gate (#406)", async () => {
      const { confirmAndExportWorkspace } = await import("@/lib/exportWorkspace");
      const ws = makeWorkspace({ id: "ws-1" });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      fireEvent.click(screen.getByText("Export workspace…"));
      expect(confirmAndExportWorkspace).toHaveBeenCalledWith(ws, expect.any(Function));
    });

    it("still shows an action's confirm dialog after the palette has closed", async () => {
      const { confirmAndExportWorkspace } = await import("@/lib/exportWorkspace");
      const ws = makeWorkspace({ id: "ws-1" });
      const { rerender } = await act(async () => render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />));
      fireEvent.click(screen.getByText("Export workspace…"));
      const confirm = vi.mocked(confirmAndExportWorkspace).mock.lastCall![1];
      await act(async () => { rerender(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} open={false} />); });
      act(() => { void confirm({ title: "Export?" }); });
      expect(screen.getByRole("alertdialog", { name: "Export?" })).toBeInTheDocument();
    });

    it("opens the preview pane for the active workspace, revealing the panel on the preview tab (#403)", async () => {
      const { revealWorkspacePanelTab } = await import("@/lib/workspacePanelTab");
      const ws = makeWorkspace({ id: "ws-1" });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      fireEvent.click(screen.getByText("Open browser pane"));
      expect(revealWorkspacePanelTab).toHaveBeenCalledWith("ws-1", "preview");
      expect(mockState.openPreviewPane).toHaveBeenCalledWith("ws-1");
    });
  });

  describe("Files (/ prefix)", () => {
    it("shows recent files for the active workspace, filtered by the query", async () => {
      const ws = makeWorkspace({ id: "ws-1" });
      mockRecentFilesState.files = { "ws-1": [{ name: "index.ts", path: "/p/index.ts" }, { name: "app.tsx", path: "/p/app.tsx" }] };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/index" },
      });
      expect(screen.getByRole("option", { name: /index\.ts/i })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /app\.tsx/i })).not.toBeInTheDocument();
    });

    it("clicking a file calls openFile for the active workspace and closes", async () => {
      const ws = makeWorkspace({ id: "ws-1" });
      mockRecentFilesState.files = { "ws-1": [{ name: "index.ts", path: "/p/index.ts" }] };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/" },
      });
      fireEvent.click(screen.getByText("index.ts"));
      expect(mockState.openFile).toHaveBeenCalledWith("ws-1", { name: "index.ts", path: "/p/index.ts" });
      expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
    });

    it("shows no file items without an active workspace, and does not enter files mode", () => {
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/" },
      });
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      const filesHint = within(screen.getByRole("group", { name: "Search prefixes" })).getByText("Files");
      expect(filesHint.className).not.toContain("text-foreground");
      expect(filesHint.className).toContain("text-faint-foreground");
    });

    it("does not hijack folder-path search when there is no active workspace to show files for", () => {
      mockState.workspaces = [makeWorkspace({ id: "ws-1", name: "App", folder: "/home/user/frontend" })];
      render(<CommandPalette {...DEFAULT_PROPS} />);
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/home" },
      });
      expect(screen.getByText("App")).toBeInTheDocument();
    });

    it("loads the workspace's full file index once entering files mode", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/" },
      });
      expect(mockFileIndexState.load).toHaveBeenCalledWith("ws-1", "/home/user/project", undefined);
    });

    it("searches the full file index (not just recents) once a query narrows the results", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["src/deep/widget.ts", "README.md"] } };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/widget" },
      });
      expect(screen.getByRole("option", { name: /widget\.ts/i })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /README/i })).not.toBeInTheDocument();
    });

    it("clicking an indexed (non-recent) file opens it by its full workspace-relative path", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["src/deep/widget.ts"] } };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/widget" },
      });
      fireEvent.click(screen.getByRole("option", { name: /widget\.ts/i }).querySelector("button")!);
      expect(mockState.openFile).toHaveBeenCalledWith("ws-1", {
        name: "widget.ts",
        path: "/home/user/project/src/deep/widget.ts",
      });
    });

    it("does not show the same file twice when it is both recent and in the file index", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockRecentFilesState.files = { "ws-1": [{ name: "index.ts", path: "/home/user/project/index.ts" }] };
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["index.ts"] } };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/index" },
      });
      expect(screen.getAllByRole("option", { name: /index\.ts/i })).toHaveLength(1);
    });

    it("shows the containing directory as the hint, disambiguating two same-named files", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["src/a/index.ts", "src/b/index.ts"] } };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/index" },
      });
      expect(screen.getByText("src/a")).toBeInTheDocument();
      expect(screen.getByText("src/b")).toBeInTheDocument();
    });

    it("caps rendered file results so a broad query against a huge index doesn't render thousands of rows", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockFileIndexState.entries = {
        "ws-1": { status: "done", files: Array.from({ length: 200 }, (_, i) => `file-${i}.ts`) },
      };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/file" },
      });
      expect(screen.getAllByRole("option", { name: /file-\d+\.ts/i }).length).toBeLessThanOrEqual(50);
    });

    it("matches a directory-fragment query against the relative path, not just the basename", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["src/store/workspaces.ts", "README.md"] } };
      await act(async () => {
        render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/store/work" },
      });
      expect(screen.getByRole("option", { name: /workspaces\.ts/i })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /README/i })).not.toBeInTheDocument();
    });

    it("reloads the file index when it's invalidated (git-changed) while the palette is still open in files mode", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockFileIndexState.entries = { "ws-1": { status: "done", files: ["a.ts"] } };
      const { rerender } = await act(async () => {
        return render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });
      fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
        target: { value: "/" },
      });
      expect(mockFileIndexState.load).toHaveBeenCalledTimes(1);

      // Simulate invalidate(): the entry is gone, as it would be after a
      // real invalidate() call removed it from the store.
      mockFileIndexState.entries = {};
      await act(async () => {
        rerender(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />);
      });

      expect(mockFileIndexState.load).toHaveBeenCalledTimes(2);
    });
  });

  describe("Scripts (! prefix)", () => {
    it("does not fetch npm scripts just from opening the palette with an active workspace", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("fetches and shows the active workspace's npm scripts, filtered by the query", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockInvoke.mockResolvedValue({ package_manager: "pnpm", scripts: [{ name: "build", command: "vite build" }, { name: "test", command: "vitest" }] });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
          target: { value: "!build" },
        });
      });
      expect(screen.getByText("build")).toBeInTheDocument();
      expect(screen.queryByText("test")).not.toBeInTheDocument();
    });

    it("keeps the fetched scripts across a close and reopen", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockInvoke.mockResolvedValue({ package_manager: "pnpm", scripts: [{ name: "build", command: "vite build" }] });
      const props = { ...DEFAULT_PROPS, activeWorkspace: ws, initialQuery: "!" };
      const { rerender } = await act(async () => render(<CommandPalette {...props} />));
      expect(screen.getByText("build")).toBeInTheDocument();
      await act(async () => { rerender(<CommandPalette {...props} open={false} />); });
      expect(screen.queryByText("build")).not.toBeInTheDocument();
      mockInvoke.mockClear();
      await act(async () => { rerender(<CommandPalette {...props} />); });
      expect(screen.getByText("build")).toBeInTheDocument();
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("does not show a previous workspace's scripts after switching to a different active workspace", async () => {
      const wsA = makeWorkspace({ id: "ws-a", folder: "/home/user/a" });
      const wsB = makeWorkspace({ id: "ws-b", folder: "/home/user/b" });
      mockInvoke.mockImplementation((cmd: string, args: { folder: string }) => {
        if (cmd !== "read_npm_scripts") return Promise.resolve(null);
        const scripts = args.folder === "/home/user/a" ? [{ name: "build-a", command: "vite build" }] : [{ name: "build-b", command: "vite build" }];
        return Promise.resolve({ package_manager: "npm", scripts });
      });
      const { rerender } = await act(async () => {
        return render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={wsA} />);
      });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
          target: { value: "!" },
        });
      });
      expect(screen.getByText("build-a")).toBeInTheDocument();

      await act(async () => {
        rerender(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={wsB} />);
      });
      expect(screen.queryByText("build-a")).not.toBeInTheDocument();
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByText("build-b")).toBeInTheDocument();
    });

    it("running a script builds the invocation and calls runScript for the active workspace", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "read_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [{ name: "build", command: "vite build" }] });
        if (cmd === "read_run_config") return Promise.resolve({ run_command: "bash", run_args_prefix: ["-c"] });
        return Promise.resolve(null);
      });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
          target: { value: "!" },
        });
      });
      await act(async () => { await Promise.resolve(); });
      fireEvent.click(screen.getByText("build"));
      expect(mockState.runScript).toHaveBeenCalledWith("ws-1", {
        name: "build",
        command: "bash",
        args: ["-c", "npm run build"],
        cwd: "/home/user/project",
      });
    });

    it("running a script for a remote workspace builds an ssh-wrapped invocation, without ever fetching a local run-config", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project", remoteHost: "myhost" });
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "read_remote_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [{ name: "build", command: "vite build" }] });
        return Promise.resolve(null);
      });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
          target: { value: "!" },
        });
      });
      await act(async () => { await Promise.resolve(); });
      fireEvent.click(screen.getByText("build"));

      expect(mockInvoke).not.toHaveBeenCalledWith("read_run_config");
      expect(mockState.runScript).toHaveBeenCalledTimes(1);
      const [wsId, spec] = mockState.runScript.mock.calls[0];
      expect(wsId).toBe("ws-1");
      expect(spec.command).toBe("ssh");
      expect(spec.cwd).toBeUndefined();
      expect(spec.args).toContain("myhost");
      const scriptArg = spec.args[spec.args.length - 1] as string;
      // The remote command itself is a fixed, secret-free reader — the script
      // (including the folder) travels via stdin instead of argv.
      expect(scriptArg).toBe("bash --norc -s");
      expect(spec.stdin).toBe(`export COLORTERM='truecolor'; export TERM_PROGRAM='atelier'; cd '/home/user/project' && ${LOGIN_SHELL_HANDOFF} || exit $?\nnpm run build\n`);
    });

    it("forwards workspace/project env into a remote script run (#416)", async () => {
      mockProjectsState.projects = [{ id: "p1", name: "Atelier", env: { FROM_PROJECT: "x" } }];
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project", remoteHost: "myhost", env: { FOO: "bar" } });
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "read_remote_npm_scripts") return Promise.resolve({ package_manager: "npm", scripts: [{ name: "build", command: "vite build" }] });
        return Promise.resolve(null);
      });
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
          target: { value: "!" },
        });
      });
      await act(async () => { await Promise.resolve(); });
      fireEvent.click(screen.getByText("build"));

      const [, spec] = mockState.runScript.mock.calls[0];
      expect(spec.stdin).toContain("export FROM_PROJECT='x'; ");
      expect(spec.stdin).toContain("export FOO='bar'; ");
      expect(spec.stdin).toContain("npm run build");
    });

    it("falls back to an empty scripts list when the npm-scripts fetch fails", async () => {
      const ws = makeWorkspace({ id: "ws-1", folder: "/home/user/project" });
      mockInvoke.mockRejectedValue(new Error("boom"));
      await act(async () => { render(<CommandPalette {...DEFAULT_PROPS} activeWorkspace={ws} />); });
      await act(async () => {
        fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
          target: { value: "!" },
        });
      });
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByText('No matches for "!"')).toBeInTheDocument();
    });
  });

  it("reopens a closed pane, told apart by its workspace, machine and agent", () => {
    mockState.workspaces = [
      makeWorkspace({ id: "ws-1", name: "storefront" }),
      makeWorkspace({ id: "ws-2", name: "checkout", remoteHost: "buildbox" }),
    ];
    const closed = (id: string, over: Partial<ClosedPane>): ClosedPane => ({
      id, workspaceId: "ws-1", label: "api tests", agentId: "claude", closedAt: Date.now() - 60_000,
      blueprint: { root: null, activeIndex: -1 }, place: { leafId: id, index: 0 }, ...over,
    });
    useClosedPanes.setState({
      panes: [closed("a", {}), closed("b", { workspaceId: "ws-2", agentId: "codex" }), closed("c", { label: "SHELL", agentId: undefined })],
    });
    render(<TooltipProvider><CommandPalette {...DEFAULT_PROPS} /></TooltipProvider>);
    fireEvent.change(screen.getByRole("combobox", { name: "Search commands, workspaces, files, and actions" }), {
      target: { value: ">reopen" },
    });
    const rows = screen.getAllByRole("option", { name: /reopen/i });
    expect(rows.map((row) => row.textContent)).toEqual([
      "Reopen api testsstorefront, Claude Codeclosed 1m ago",
      "Reopen api testscheckout on buildbox, Codex, new conversationclosed 1m ago",
      "Reopen SHELLstorefrontclosed 1m ago",
    ]);
    fireEvent.click(within(rows[1]).getByRole("button"));
    expect(mockReopenPane).toHaveBeenCalledExactlyOnceWith("b");
  });
});
