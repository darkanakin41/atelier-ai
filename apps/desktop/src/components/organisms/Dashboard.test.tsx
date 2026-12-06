import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, fireEvent, act, within } from "@testing-library/react";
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

type MockAttention = { tool?: string; command?: string; options: string[]; summary: string; capturedAt: number };
type MockSession = { sessionId: string; kind: string; status: string; name?: string; attention?: MockAttention };
type MockLeaf = { id: string; type: "leaf"; session: MockSession };
type MockSplit = { id: string; type: "split"; direction: string; children: (MockLeaf | MockSplit)[] };
type MockLayout = { root: MockLeaf | MockSplit | null; activeSessionId: string };
type MockWorkspace = { id: string; name?: string; projectId: string; agentId: string; lastOpenedAt?: number; pinned?: boolean; remoteHost?: string };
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

function metricFor(label: string): HTMLElement {
  const metric = screen
    .getAllByTestId("dashboard-metric")
    .find((el) => el.textContent?.startsWith(label));
  if (!metric) throw new Error(`No dashboard metric for "${label}"`);
  return metric;
}

function machinesBand(): HTMLElement {
  return screen.getByRole("heading", { level: 3, name: "Machines" }).parentElement as HTMLElement;
}

import { Dashboard } from "./Dashboard";
import { useNotifications } from "@/store/notifications";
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
  toastError.mockReset();
  toastWarning.mockReset();
  mockInvoke.mockReset();
  mockOpenDialog.mockReset();
  useSshHosts.setState({ hosts: [] });
  useSettings.setState({ defaultAgentId: "claude" });
  useAgentAvailability.setState({ availability: {}, checked: false, recheck: vi.fn() });
});

const DEFAULT_PROPS = {
  onClose: vi.fn(),
  onOpenProject: vi.fn(),
  onOpenFolder: vi.fn(),
  onOpenRemoteFolder: vi.fn(),
  onAddSshHost: vi.fn(),
  onNewWorkspace: vi.fn(),
  onOpenMachines: vi.fn(),
};

describe("Dashboard Escape", () => {
  it("calls onClose on Escape", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Dashboard first run", () => {
  it("leads with the folder, not a project", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
    expect(screen.getByText("Pick a folder. Atelier starts Claude Code in it.")).toBeInTheDocument();
    expect(screen.queryByText("Your projects")).not.toBeInTheDocument();
    expect(screen.queryByText("New project")).not.toBeInTheDocument();
  });

  it("passes the chosen agent to onOpenFolder", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder…" }));
    expect(DEFAULT_PROPS.onOpenFolder).toHaveBeenCalledWith("claude");
  });

  it("stays on the guided first run when SSH hosts exist but there are no projects yet (#530)", () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open a folder…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open a folder on prod…" })).toBeInTheDocument();
    expect(screen.queryByText("Your projects")).not.toBeInTheDocument();
  });
});

describe("Dashboard with existing projects", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("renders an h1 heading", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeInTheDocument();
  });

  it("calls onNewWorkspace when the New workspace button is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "New workspace" }));
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalledTimes(1);
  });

  it("renders a card for each project with its workspace count and agents", () => {
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "w1", projectId: "p1", agentId: "claude" },
      { id: "w2", name: "w2", projectId: "p1", agentId: "opencode" },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    // Both the project row and the Machines band show "2 workspaces"; only
    // the project row's button also carries the project name.
    const projectRow = screen
      .getAllByText("2 workspaces")
      .find((el) => el.closest("button")?.textContent?.includes("Atelier"));
    expect(projectRow?.closest("button")).toHaveTextContent("Atelier");
    expect(screen.getByText("Claude Code, OpenCode")).toBeInTheDocument();
  });

  it("shows singular 'workspace' for a count of 1", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "w1", projectId: "p1", agentId: "claude" }];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getAllByText("1 workspace").some((el) => el.closest("button"))).toBe(true);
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

  it("renders a labelled Import workspace action beside New workspace", () => {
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

  it("shows recent activity and deep-links the event's session", async () => {
    useNotifications.setState({
      events: [
        { id: "e1", type: "blocked", workspaceId: "w1", paneId: "s1", message: "Atelier — Claude — Needs your input", timestamp: Date.now(), read: false },
      ],
    });
    render(<Dashboard {...DEFAULT_PROPS} />);
    const row = screen.getByText("Atelier — Claude — Needs your input").closest("button");
    expect(row).not.toBeNull();
    await userEvent.click(row!);
    expect(mockWorkspacesState.jumpToSession).toHaveBeenCalledWith("w1", "s1");
    useNotifications.setState({ events: [] });
  });

  it("shows a 'Needs you' row for a blocked session and deep-links via jumpToSession", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Fix bug" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByRole("heading", { level: 3, name: "Needs you" })).toBeInTheDocument();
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
    const runningBand = screen.getByText("Running now").parentElement as HTMLElement;
    expect(within(runningBand).getByText("1 session")).toBeInTheDocument();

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

    const runningBand = screen.getByText("Running now").parentElement as HTMLElement;
    expect(within(runningBand).getByText("2 sessions")).toBeInTheDocument();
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

  it("shows a persistent all-clear row in place of blocked rows when nothing is blocked", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 3, name: "Needs you" })).toBeInTheDocument();
    expect(screen.getByText("All clear — nothing needs you.")).toBeInTheDocument();
  });

  it("omits the running and recent bands when there is no running, blocked, or idle workspace", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByText("Running now")).not.toBeInTheDocument();
    expect(screen.queryByText("Pick up where you left off")).not.toBeInTheDocument();
    expect(screen.queryByText("Recently closed")).not.toBeInTheDocument();
  });

  it("renders the top system strip with running, needs-you, project, and workspace counts", () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier" },
      { id: "p2", name: "Other" },
    ];
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" },
      { id: "w2", name: "Beta", projectId: "p2", agentId: "claude" },
      { id: "w3", name: "Gamma", projectId: "p1", agentId: "claude" },
    ];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" },
      w2: { root: sessionLeaf({ sessionId: "s2", kind: "agent", status: "blocked", name: "Fix bug" }), activeSessionId: "s2" },
    };

    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(within(metricFor("Running")).getByText("1")).toBeInTheDocument();
    expect(within(metricFor("Needs you")).getByText("1")).toBeInTheDocument();
    expect(within(metricFor("Projects")).getByText("2")).toBeInTheDocument();
    expect(within(metricFor("Workspaces")).getByText("3")).toBeInTheDocument();
  });

  it("shows the tool, summary, and waiting time on a blocked row", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: {
        root: sessionLeaf({
          sessionId: "s1",
          kind: "agent",
          status: "blocked",
          name: "Fix bug",
          attention: {
            tool: "Bash",
            command: "pnpm test",
            options: ["Yes"],
            summary: "Run the test suite?",
            capturedAt: Date.now(),
          },
        }),
        activeSessionId: "s1",
      },
    };

    render(<Dashboard {...DEFAULT_PROPS} />);

    expect(screen.getByText("Bash")).toBeInTheDocument();
    expect(screen.getByText("Run the test suite?")).toBeInTheDocument();
    expect(screen.getByText("<1m")).toBeInTheDocument();
  });
});

describe("Dashboard bands: Machines", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("renders the Machines band with the local machine and its workspace/running counts", () => {
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" },
      { id: "w2", name: "Beta", projectId: "p1", agentId: "claude" },
    ];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);

    const band = machinesBand();
    expect(within(band).getByText("This machine")).toBeInTheDocument();
    expect(within(band).getByText("2 workspaces · 1 running")).toBeInTheDocument();
  });

  it("counts workspaces per registered SSH host alongside local ones", () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" },
      { id: "w2", name: "Beta", projectId: "p1", agentId: "claude", remoteHost: "prod" },
      { id: "w3", name: "Gamma", projectId: "p1", agentId: "claude", remoteHost: "prod" },
    ];
    mockWorkspacesState.layouts = {
      w2: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);

    const band = machinesBand();
    expect(within(band).getByText("This machine")).toBeInTheDocument();
    expect(within(band).getByText("prod")).toBeInTheDocument();
    expect(within(band).getByText("1 workspace")).toBeInTheDocument();
    expect(within(band).getByText("2 workspaces · 1 running")).toBeInTheDocument();
  });

  it("still renders a registered host with no workspaces, marked 'No workspaces'", () => {
    useSshHosts.setState({ hosts: [{ alias: "lab", hostname: "10.0.0.2" }] });
    render(<Dashboard {...DEFAULT_PROPS} />);

    const band = machinesBand();
    expect(within(band).getByText("lab")).toBeInTheDocument();
    expect(within(band).getAllByText("No workspaces")).toHaveLength(2);
  });

  it("shows the amber tone on a machine with a blocked workspace", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Fix bug" }), activeSessionId: "s1" },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);

    const band = machinesBand();
    expect(within(band).getByRole("img", { name: "Blocked" })).toBeInTheDocument();
    expect(within(band).getByText("1 workspace · 1 running")).toBeInTheDocument();
  });

  it("shows the empty line, with no action, when there are no hosts and no local workspaces", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);

    const band = machinesBand();
    expect(
      within(band).getByText("No machines configured — add one in Settings → Machines."),
    ).toBeInTheDocument();
    expect(within(band).queryByText("This machine")).not.toBeInTheDocument();
    expect(within(band).queryByRole("button")).not.toBeInTheDocument();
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

describe("Dashboard Home IA", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("puts Projects above Running now and Recent", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);
    const projects = screen.getByRole("heading", { level: 3, name: "Projects" });
    const running = screen.getByRole("heading", { level: 3, name: "Running now" });
    expect(projects.compareDocumentPosition(running) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("makes the Needs you and Workspaces tiles actionable", async () => {
    const user = userEvent.setup();
    const onOpenAttentionQueue = vi.fn();
    const onFocusSidebar = vi.fn();
    render(
      <Dashboard {...DEFAULT_PROPS} onOpenAttentionQueue={onOpenAttentionQueue} onFocusSidebar={onFocusSidebar} />,
    );

    await user.click(metricFor("Needs you").closest("button")!);
    expect(onOpenAttentionQueue).toHaveBeenCalledTimes(1);

    await user.click(metricFor("Workspaces").closest("button")!);
    expect(onFocusSidebar).toHaveBeenCalledTimes(1);
  });
});
