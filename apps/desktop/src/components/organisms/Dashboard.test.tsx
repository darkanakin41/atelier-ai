import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { collectLeaves } from "@/lib/paneTree";
import type { PaneNode } from "@/lib/workspaceTypes";

const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, warning: toastWarning } }));

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const mockOpenDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpenDialog }));

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

type MockProject = { id: string; name: string; host?: string };
const mockProjectsState = vi.hoisted(() => ({
  projects: [] as MockProject[],
  create: vi.fn(),
}));
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: typeof mockProjectsState) => unknown) => sel(mockProjectsState),
}));

type MockSession = { sessionId: string; kind: string; status: string; name?: string };
type MockLeaf = { id: string; type: "leaf"; session: MockSession };
type MockSplit = { id: string; type: "split"; direction: string; children: (MockLeaf | MockSplit)[] };
type MockLayout = { root: MockLeaf | MockSplit | null; activeSessionId: string };
type MockWorkspace = { id: string; name?: string; projectId: string; agentId: string; lastOpenedAt?: number; pinned?: boolean };
type MockSnapshot = { id: string; name: string; folder: string; agentId: string; remoteHost?: string; projectId?: string; lastOpenedAt: number };
const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as MockWorkspace[],
  history: [] as MockSnapshot[],
  layouts: {} as Record<string, MockLayout>,
  create: vi.fn(),
  open: vi.fn(),
  jumpToSession: vi.fn(),
  removeHistoryEntry: vi.fn(),
}));
const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn());

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
    { getState: () => mockWorkspacesState },
  ),
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
  // Mirrors the real useWorkspaceStatusSignatures (store/workspaces.ts)
  // against this test's own mocked layouts, using the real collectLeaves
  // (paneTree.ts isn't mocked in this file) so it can't drift from it.
  useWorkspaceStatusSignatures: () => {
    const sig: Record<string, string> = {};
    for (const [workspaceId, layout] of Object.entries(mockWorkspacesState.layouts)) {
      sig[workspaceId] = collectLeaves(layout.root as PaneNode | null)
        .map((l) => `${l.session.status}:${l.session.name ?? ""}`)
        .join(",");
    }
    return sig;
  },
}));

function sessionLeaf(session: MockSession): MockLeaf {
  return { id: session.sessionId, type: "leaf", session };
}

const mockExtractDroppedFolderPaths = vi.hoisted(() => vi.fn(() => [] as string[]));
const mockOpenFoldersAsWorkspaces = vi.hoisted(() => vi.fn(() => Promise.resolve([] as string[])));
const MockOpenFoldersError = vi.hoisted(() =>
  class MockOpenFoldersError extends Error {
    constructor(
      public readonly createdIds: string[],
      public readonly reason: unknown,
    ) {
      super("Failed to open one or more dropped folders");
    }
  },
);
vi.mock("@/lib/openFolderWorkspace", () => ({
  extractDroppedFolderPaths: mockExtractDroppedFolderPaths,
  openFoldersAsWorkspaces: mockOpenFoldersAsWorkspaces,
  OpenFoldersError: MockOpenFoldersError,
}));

import { Dashboard } from "./Dashboard";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { useAgentAvailability } from "@/store/agentAvailability";

beforeEach(() => {
  vi.clearAllMocks();
  mockProjectsState.projects = [];
  mockProjectsState.create.mockResolvedValue("p-new");
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.history = [];
  mockWorkspacesState.layouts = {};
  mockFindOrCreateProjectByFolder.mockReset();
  mockExtractDroppedFolderPaths.mockReset().mockReturnValue([]);
  mockOpenFoldersAsWorkspaces.mockReset().mockResolvedValue([]);
  toastError.mockReset();
  toastWarning.mockReset();
  mockInvoke.mockReset();
  mockOpenDialog.mockReset();
  useSshHosts.setState({ hosts: [] });
  useSettings.setState({ defaultAgentId: "claude" });
  useAgentAvailability.setState({ availability: {}, checked: false, recheck: vi.fn() });
});

const DEFAULT_PROPS = {
  onOpenProject: vi.fn(),
  onOpenFolder: vi.fn(),
  onAddSshHost: vi.fn(),
};

describe("Dashboard first run", () => {
  it("leads with the folder, not a project", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
    expect(screen.getByText("Pick a folder. Atelier starts Claude Code in it.")).toBeInTheDocument();
    expect(screen.queryByText("Your projects")).not.toBeInTheDocument();
    expect(screen.queryByText("New project")).not.toBeInTheDocument();
  });

  it("calls onOpenFolder when the primary button is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder…" }));
    expect(DEFAULT_PROPS.onOpenFolder).toHaveBeenCalledTimes(1);
  });

  it("offers a labelled Import workspace action beside Open a folder on first run too", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: "Import workspace" })).toBeInTheDocument();
  });

  it("calls onAddSshHost when the SSH host link is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Add an SSH host" }));
    expect(DEFAULT_PROPS.onAddSshHost).toHaveBeenCalledTimes(1);
  });

  it("exits first run once an SSH host exists, so a remote project can be created", () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByRole("heading", { level: 1, name: "Atelier" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("New project")).toBeInTheDocument();
  });

  it("does not show the no-agent hint before the install check has completed (#477)", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByText(/No agent CLI found/)).not.toBeInTheDocument();
  });

  it("does not show the no-agent hint once at least one agent is installed (#477)", () => {
    useAgentAvailability.setState({
      availability: { claude: true, opencode: false, codex: false, pi: false },
      checked: true,
    });
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByText(/No agent CLI found/)).not.toBeInTheDocument();
  });

  it("shows a clear message with an install link before creating a workspace when no agent CLI is installed (#477)", () => {
    useAgentAvailability.setState({
      availability: { claude: false, opencode: false, codex: false, pi: false },
      checked: true,
    });
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("status")).toHaveTextContent(/No agent CLI found on this machine/);
    expect(screen.getByRole("link", { name: "Claude Code" })).toHaveAttribute(
      "href",
      "https://docs.claude.com/en/docs/claude-code",
    );
  });

  it("re-runs the install check when the no-agent hint's recheck action is clicked (#477)", async () => {
    const recheck = vi.fn().mockResolvedValue(undefined);
    useAgentAvailability.setState({
      availability: { claude: false, opencode: false, codex: false, pi: false },
      checked: true,
      recheck,
    });
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "I installed it — recheck" }));
    expect(recheck).toHaveBeenCalledTimes(1);
  });
});

describe("Dashboard with existing projects", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("renders an h1 heading", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
  });

  it("calls onOpenFolder when the Open a folder button is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder…" }));
    expect(DEFAULT_PROPS.onOpenFolder).toHaveBeenCalledTimes(1);
  });

  it("renders a card for each project with its workspace count and agents", () => {
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "w1", projectId: "p1", agentId: "claude" },
      { id: "w2", name: "w2", projectId: "p1", agentId: "opencode" },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    // "Atelier" also labels the idle w1/w2 rows in "Pick up where you left
    // off" here, so the project row itself is found via its unique stats text.
    expect(screen.getByText("2 workspaces").closest("button")).toHaveTextContent("Atelier");
    expect(screen.getByText("Claude Code, OpenCode")).toBeInTheDocument();
  });

  it("shows singular 'workspace' for a count of 1", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "w1", projectId: "p1", agentId: "claude" }];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("1 workspace")).toBeInTheDocument();
  });

  it("shows 0 workspaces for a project with none", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("0 workspaces")).toBeInTheDocument();
  });

  it("calls onOpenProject when a project card is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("Atelier"));
    expect(DEFAULT_PROPS.onOpenProject).toHaveBeenCalledWith("p1");
  });

  it("associates the DEFAULT AGENT label with its control, and never offers a MACHINE picker", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));

    expect(screen.getByRole("radiogroup", { name: "DEFAULT AGENT" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "MACHINE" })).not.toBeInTheDocument();
  });

  it("creates a local project and opens it", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "My Project");
    await user.click(screen.getByText("Create"));
    await waitFor(() =>
      expect(mockProjectsState.create).toHaveBeenCalledWith({ name: "My Project", defaultAgentId: "claude" }),
    );
    await waitFor(() => expect(DEFAULT_PROPS.onOpenProject).toHaveBeenCalledWith("p-new"));
  });

  it("disables Create until a name is entered, and says why", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    const create = screen.getByRole("button", { name: "Create" });
    expect(create).toBeDisabled();
    expect(create).toHaveAccessibleDescription("Name the project");
  });

  it("toasts the failure with a Retry action and keeps the form open when creating the project fails", async () => {
    mockProjectsState.create.mockRejectedValueOnce(new Error("store unavailable"));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "My Project");
    await user.click(screen.getByText("Create"));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Couldn't create project",
        expect.objectContaining({ description: "store unavailable", action: expect.objectContaining({ label: "Retry" }) }),
      ),
    );
    expect(DEFAULT_PROPS.onOpenProject).not.toHaveBeenCalled();
    expect(screen.getByLabelText("NAME")).toHaveValue("My Project");
  });

  it("retries the project creation with the current name from the toast's Retry action and opens it", async () => {
    mockProjectsState.create.mockRejectedValueOnce(new Error("store unavailable"));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "My Project");
    await user.click(screen.getByText("Create"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await user.type(screen.getByLabelText("NAME"), " 2");

    await act(async () => toastError.mock.calls[0][1].action.onClick());

    await waitFor(() => expect(DEFAULT_PROPS.onOpenProject).toHaveBeenCalledWith("p-new"));
    expect(mockProjectsState.create).toHaveBeenCalledTimes(2);
    expect(mockProjectsState.create).toHaveBeenLastCalledWith({ name: "My Project 2", defaultAgentId: "claude" });
  });

  it("does nothing on Retry once the new-project form was closed", async () => {
    mockProjectsState.create.mockRejectedValueOnce(new Error("store unavailable"));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "My Project");
    await user.click(screen.getByText("Create"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    await user.click(screen.getByText("Cancel"));

    await act(async () => toastError.mock.calls[0][1].action.onClick());

    expect(mockProjectsState.create).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onOpenProject).not.toHaveBeenCalled();
  });

  it("cancels the new-project form without creating", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "Draft");
    await user.click(screen.getByText("Cancel"));
    expect(mockProjectsState.create).not.toHaveBeenCalled();
    expect(screen.getByText("New project")).toBeInTheDocument();
  });

  it("closes the new-project form on Escape without creating (#352)", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "Draft");
    fireEvent.keyDown(screen.getByLabelText("NAME"), { key: "Escape" });
    expect(mockProjectsState.create).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("NAME")).not.toBeInTheDocument();
    expect(screen.getByText("New project")).toBeInTheDocument();
  });
});

describe("Dashboard import workspace (#351)", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("renders a labelled Import workspace action beside Open a folder", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: "Import workspace" })).toBeInTheDocument();
  });

  it("does nothing when the file dialog is cancelled", async () => {
    mockOpenDialog.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(mockWorkspacesState.create).not.toHaveBeenCalled();
  });

  it("shows an error toast and does not create a workspace for an invalid file", async () => {
    mockOpenDialog.mockResolvedValue("/path/ws.json");
    mockInvoke.mockResolvedValue("{ not json");
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(mockWorkspacesState.create).not.toHaveBeenCalled();
  });

  it("asks for confirmation, showing the folder, before creating the workspace", async () => {
    mockOpenDialog.mockResolvedValue("/path/ws.json");
    mockInvoke.mockResolvedValue(
      JSON.stringify({ version: 1, name: "WS", folder: "/repo/imported", agentId: "claude" }),
    );
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText('Import "WS"?')).toBeInTheDocument();
    expect(screen.getByText(/Folder: \/repo\/imported/)).toBeInTheDocument();
    expect(mockWorkspacesState.create).not.toHaveBeenCalled();
  });

  it("does not create a workspace when the confirmation is cancelled", async () => {
    mockOpenDialog.mockResolvedValue("/path/ws.json");
    mockInvoke.mockResolvedValue(
      JSON.stringify({ version: 1, name: "WS", folder: "/repo/imported", agentId: "claude" }),
    );
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    expect(mockWorkspacesState.create).not.toHaveBeenCalled();
  });

  it("resolves a project from the file's folder, creates the workspace, and opens it once confirmed", async () => {
    mockOpenDialog.mockResolvedValue("/path/ws.json");
    mockInvoke.mockResolvedValue(
      JSON.stringify({ version: 1, name: "WS", folder: "/repo/imported", agentId: "claude" }),
    );
    mockFindOrCreateProjectByFolder.mockResolvedValue("p-imported");
    mockWorkspacesState.create.mockResolvedValue("ws-imported");
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    await user.click(await screen.findByRole("button", { name: "Import" }));
    await waitFor(() =>
      expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/repo/imported", "claude", undefined),
    );
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "WS",
        folder: "/repo/imported",
        agentId: "claude",
        remoteHost: undefined,
        projectId: "p-imported",
        env: undefined,
        setup: undefined,
        run: undefined,
      }),
    );
    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-imported"));
  });

  it("warns about env keys that aren't valid shell identifiers for a remote import (#422)", async () => {
    mockOpenDialog.mockResolvedValue("/path/ws.json");
    mockInvoke.mockResolvedValue(
      JSON.stringify({
        version: 1,
        name: "WS",
        folder: "/repo/imported",
        agentId: "claude",
        remoteHost: "myhost",
        env: { "FOO BAR": "x", OK: "yes" },
      }),
    );
    mockFindOrCreateProjectByFolder.mockResolvedValue("p-imported");
    mockWorkspacesState.create.mockResolvedValue("ws-imported");
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    await user.click(await screen.findByRole("button", { name: "Import" }));
    await waitFor(() => expect(mockWorkspacesState.create).toHaveBeenCalled());
    expect(toastWarning).toHaveBeenCalledWith(
      expect.stringMatching(/invalid environment variable/i),
      expect.objectContaining({ description: expect.stringContaining("FOO BAR") }),
    );
  });

  it("shows an error toast and does not open a workspace when project resolution fails", async () => {
    mockOpenDialog.mockResolvedValue("/path/ws.json");
    mockInvoke.mockResolvedValue(
      JSON.stringify({ version: 1, name: "WS", folder: "/repo/imported", agentId: "claude" }),
    );
    mockFindOrCreateProjectByFolder.mockRejectedValue(new Error("disk full"));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    await user.click(await screen.findByRole("button", { name: "Import" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't import workspace"));
    expect(mockWorkspacesState.create).not.toHaveBeenCalled();
    expect(mockWorkspacesState.open).not.toHaveBeenCalled();
  });

  it("shows an error toast when the file dialog or file read itself fails", async () => {
    mockOpenDialog.mockRejectedValue(new Error("dialog closed"));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Import workspace" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't import workspace"));
  });
});

describe("Dashboard bands", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("shows a 'Needs you' row for a blocked session and deep-links via jumpToSession", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Fix bug" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(screen.getByText("Fix bug")).toBeInTheDocument();

    await user.click(screen.getByText("Fix bug"));
    expect(mockWorkspacesState.jumpToSession).toHaveBeenCalledWith("w1", "s1");
  });

  it("refreshes a blocked row's name once its session is renamed (#493 — name must be folded into the status signature)", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Fix bug" }), activeSessionId: "s1" },
    };
    const { rerender } = render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("Fix bug")).toBeInTheDocument();

    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Renamed" }), activeSessionId: "s1" },
    };
    rerender(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.queryByText("Fix bug")).not.toBeInTheDocument();
    expect(screen.getByText("Renamed")).toBeInTheDocument();
  });

  it("shows a 'Running now' row for a workspace with a live pane and opens it on click", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByText("Running now")).toBeInTheDocument();
    expect(screen.getByText("1 session")).toBeInTheDocument();

    await user.click(screen.getByText("Alpha"));
    expect(mockWorkspacesState.open).toHaveBeenCalledWith("w1");
  });

  it("pluralizes the 'Running now' session count for more than one live pane", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: {
        root: {
          id: "split1",
          type: "split",
          direction: "horizontal",
          children: [
            sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }),
            sessionLeaf({ sessionId: "s2", kind: "terminal", status: "idle" }),
          ],
        },
        activeSessionId: "s1",
      },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByText("2 sessions")).toBeInTheDocument();
  });

  it("shows a 'Pick up where you left off' row for an idle workspace, sorted most-recent first", async () => {
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "Older", projectId: "p1", agentId: "claude", lastOpenedAt: 100 },
      { id: "w2", name: "Newer", projectId: "p1", agentId: "claude", lastOpenedAt: 200 },
    ];
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByText("Pick up where you left off")).toBeInTheDocument();
    const rowNames = screen.getAllByText(/^(Older|Newer)$/).map((el) => el.textContent);
    expect(rowNames).toEqual(["Newer", "Older"]);

    await user.click(screen.getByText("Newer"));
    expect(mockWorkspacesState.open).toHaveBeenCalledWith("w2");
  });

  it("shows 'never opened' for a 'Pick up where you left off' row with no lastOpenedAt", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Fresh", projectId: "p1", agentId: "claude" }];
    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByText("Fresh")).toBeInTheDocument();
    expect(screen.getByText("never opened")).toBeInTheDocument();
  });

  it("omits every band when there is no blocked, running, or idle workspace", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument();
    expect(screen.queryByText("Running now")).not.toBeInTheDocument();
    expect(screen.queryByText("Pick up where you left off")).not.toBeInTheDocument();
    expect(screen.queryByText("Recently closed")).not.toBeInTheDocument();
  });
});

describe("Dashboard bands: Recently closed", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("shows no Recently closed band when there is no history", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByRole("heading", { level: 3, name: "Recently closed" })).not.toBeInTheDocument();
  });

  it("lists deleted history entries across all projects, not just the current one", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Atelier session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
      { id: "h2", name: "Other project session", folder: "/repo/other", agentId: "claude", projectId: "p2", lastOpenedAt: 1000 },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 3, name: "Recently closed" })).toBeInTheDocument();
    expect(screen.getByText("Atelier session")).toBeInTheDocument();
    expect(screen.getByText("Other project session")).toBeInTheDocument();
  });

  it("does not list a history entry that still has a live workspace behind it", () => {
    mockWorkspacesState.workspaces = [{ id: "h1", name: "Atelier session", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.history = [
      { id: "h1", name: "Atelier session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByRole("heading", { level: 3, name: "Recently closed" })).not.toBeInTheDocument();
  });

  it("recreates a deleted workspace from history, scoped to its own project, and opens it", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Gone session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
    ];
    mockWorkspacesState.create.mockResolvedValue("ws-new");
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("Gone session"));
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "Gone session",
        folder: "/repo/atelier",
        agentId: "claude",
        remoteHost: undefined,
        projectId: "p1",
      }),
    );
    expect(mockFindOrCreateProjectByFolder).not.toHaveBeenCalled();
    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new"));
  });

  it("resolves a project for a pre-projects history entry with no projectId", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Ancient session", folder: "/repo/old", agentId: "claude", lastOpenedAt: 2000 },
    ];
    mockFindOrCreateProjectByFolder.mockResolvedValue("p1");
    mockWorkspacesState.create.mockResolvedValue("ws-new");
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("Ancient session"));
    await waitFor(() => expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/repo/old", "claude", undefined));
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "Ancient session",
        folder: "/repo/old",
        agentId: "claude",
        remoteHost: undefined,
        projectId: "p1",
      }),
    );
    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new"));
  });

  it("removes a history entry when dismissed", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Atelier session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
    ];
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByLabelText("Remove Atelier session from recent history"));
    expect(mockWorkspacesState.removeHistoryEntry).toHaveBeenCalledWith("h1");
  });

  it("caps the Recently closed band at 5 entries", () => {
    mockWorkspacesState.history = Array.from({ length: 7 }, (_, i) => ({
      id: `h${i}`,
      name: `Session ${i}`,
      folder: `/repo/${i}`,
      agentId: "claude",
      projectId: "p1",
      lastOpenedAt: 1000 + i,
    }));
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getAllByText(/^Session \d$/)).toHaveLength(5);
  });
});

describe("Dashboard folder drag-and-drop", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  function fakeDataTransfer(types: string[]) {
    return { types, dropEffect: "none", files: [] };
  }

  it("allows the drop and sets a copy cursor while dragging files over", () => {
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;
    const dataTransfer = fakeDataTransfer(["Files"]);
    fireEvent.dragOver(root, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("copy");
  });

  it("does not intercept dragover for a non-file drag", () => {
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;
    const dataTransfer = fakeDataTransfer(["text/uri-list"]);
    fireEvent.dragOver(root, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("none");
  });

  it("shows the drop overlay while a file-bearing drag is over the window", () => {
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer(["Files"]) });
    expect(screen.getByTestId("folder-drop-overlay")).toBeInTheDocument();
  });

  it("ignores a drag with no filesystem files (e.g. dragging in-app text/a URL)", () => {
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer(["text/uri-list"]) });
    expect(screen.queryByTestId("folder-drop-overlay")).not.toBeInTheDocument();
  });

  it("clears the overlay on dragleave", () => {
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer(["Files"]) });
    fireEvent.dragLeave(root, { dataTransfer: fakeDataTransfer(["Files"]) });
    expect(screen.queryByTestId("folder-drop-overlay")).not.toBeInTheDocument();
  });

  it("creates workspaces for the dropped folders and opens the first one", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue(["/root/a", "/root/b"]);
    mockOpenFoldersAsWorkspaces.mockResolvedValue(["ws-1", "ws-2"]);
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer(["Files"]) });
    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

    await waitFor(() =>
      expect(mockOpenFoldersAsWorkspaces).toHaveBeenCalledWith(
        ["/root/a", "/root/b"],
        "claude",
        mockWorkspacesState.create,
      ),
    );
    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-1"));
    expect(screen.queryByTestId("folder-drop-overlay")).not.toBeInTheDocument();
  });

  it("shows an honest 'not supported yet' toast on drop when the extracted folder list is empty, rather than doing nothing (#411)", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue([]);
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

    expect(toastError).toHaveBeenCalledWith("Drag-and-drop isn't supported yet — use “Open a folder” instead");
    expect(mockOpenFoldersAsWorkspaces).not.toHaveBeenCalled();
    expect(mockWorkspacesState.open).not.toHaveBeenCalled();
  });

  it("shows an error toast, logs the underlying reason, and opens nothing when no folder could be created", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue(["/root/a"]);
    const reason = new Error("boom");
    mockOpenFoldersAsWorkspaces.mockRejectedValue(new MockOpenFoldersError([], reason));
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not open the dropped folder(s)"));
    expect(mockWorkspacesState.open).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith("Could not open the dropped folder(s)", reason);
  });

  it("catches and logs a failure from opening the newly created workspace", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue(["/root/a"]);
    mockOpenFoldersAsWorkspaces.mockResolvedValue(["ws-1"]);
    const openError = new Error("could not open");
    mockWorkspacesState.open.mockImplementation(() => {
      throw openError;
    });
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-1"));
    await waitFor(() => expect(consoleError).toHaveBeenCalledWith("Could not open the created workspace", openError));
  });

  it("opens whatever succeeded and warns when only some dropped folders failed", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue(["/root/a", "/root/b"]);
    mockOpenFoldersAsWorkspaces.mockRejectedValue(new MockOpenFoldersError(["ws-1"], new Error("boom")));
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Some dropped folders could not be opened"));
    expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-1");
  });
});

describe("Dashboard first run folder drag-and-drop", () => {
  function fakeDataTransfer(types: string[]) {
    return { types, dropEffect: "none", files: [] };
  }

  it("shows the drop overlay on the first-run screen too", () => {
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer(["Files"]) });
    expect(screen.getByTestId("folder-drop-overlay")).toBeInTheDocument();
  });

  it("creates a workspace from a folder dropped on the first-run screen", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue(["/root/a"]);
    mockOpenFoldersAsWorkspaces.mockResolvedValue(["ws-1"]);
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-1"));
  });
});
