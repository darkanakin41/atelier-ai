import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { screen, waitFor, fireEvent, act, within } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";

const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError, warning: toastWarning } }));

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

// The Live table reads rate limits for each Claude login; an API-key login has none.
function defaultInvoke(cmd: string): Promise<unknown> {
  if (cmd === "read_local_rate_limits" || cmd === "read_remote_rate_limits") {
    return Promise.resolve({ status: "unavailable", reason: "test" });
  }
  return Promise.resolve(undefined);
}

const mockOpenDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpenDialog }));

type ReachabilityModule = typeof import("@/lib/useMachineReachability");
type Reachability = ReturnType<ReachabilityModule["useMachineReachability"]>;
const reachabilityOverride = vi.hoisted(() => ({ value: null as Reachability | null }));
const reachabilityActual = vi.hoisted(() => ({ module: null as ReachabilityModule | null }));
vi.mock("@/lib/useMachineReachability", async (importOriginal) => {
  reachabilityActual.module = await importOriginal<ReachabilityModule>();
  return {
    ...reachabilityActual.module,
    useMachineReachability: (hosts: string[]) =>
      reachabilityOverride.value ?? reachabilityActual.module!.useMachineReachability(hosts),
  };
});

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
type MockSession = { sessionId: string; kind: string; status: string; name?: string; attention?: MockAttention; scrollbackId?: string; finishedAt?: number };
type MockLeaf = { id: string; type: "leaf"; session: MockSession };
type MockSplit = { id: string; type: "split"; direction: string; children: (MockLeaf | MockSplit)[] };
type MockLayout = { root: MockLeaf | MockSplit | null; activeSessionId: string };
type MockWorkspace = { id: string; name?: string; folder?: string; projectId: string; agentId: string; lastOpenedAt?: number; pinned?: boolean; remoteHost?: string };
type MockSnapshot = { id: string; name: string; folder: string; agentId: string; remoteHost?: string; projectId?: string; lastOpenedAt: number };
const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as MockWorkspace[],
  history: [] as MockSnapshot[],
  layouts: {} as Record<string, MockLayout>,
  restorable: {} as Record<string, unknown>,
  clearFinished: vi.fn(),
  create: vi.fn(),
  open: vi.fn(),
  jumpToSession: vi.fn(),
  closeSession: vi.fn(),
  removeHistoryEntry: vi.fn(),
}));
const mockFindOrCreateProjectByFolder = vi.hoisted(() => vi.fn());

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
    { getState: () => mockWorkspacesState },
  ),
  findOrCreateProjectByFolder: mockFindOrCreateProjectByFolder,
}));

function sessionLeaf(session: MockSession): MockLeaf {
  return { id: session.sessionId, type: "leaf", session };
}

import { Dashboard } from "./Dashboard";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { useAgentAvailability } from "@/store/agentAvailability";
import { useSharedChanges } from "@/store/sharedChanges";
// A fresh copy per test: the probe registry is module state, and a probe left
// pending must not leak into the next test.
beforeEach(async () => {
  vi.resetModules();
  reachabilityActual.module = await vi.importActual<ReachabilityModule>("@/lib/useMachineReachability");
  vi.clearAllMocks();
  reachabilityOverride.value = null;
  mockProjectsState.projects = [];
  mockProjectsState.create.mockResolvedValue("p-new");
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.history = [];
  mockWorkspacesState.layouts = {};
  mockWorkspacesState.restorable = {};
  mockFindOrCreateProjectByFolder.mockReset();
  toastError.mockReset();
  toastWarning.mockReset();
  mockInvoke.mockReset();
  mockInvoke.mockImplementation(defaultInvoke);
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
  onCompare: vi.fn(),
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
    expect(screen.getByRole("heading", { level: 1, name: "Nothing running" })).toBeInTheDocument();
  });

  it("calls onNewWorkspace when the New workspace button is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "New workspace" }));
    expect(DEFAULT_PROPS.onNewWorkspace).toHaveBeenCalledTimes(1);
  });

  it("lists every project in Resume, including an empty one, and opens it", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier" },
      { id: "p2", name: "Empty" },
    ];
    mockWorkspacesState.workspaces = [{ id: "w1", name: "w1", projectId: "p1", agentId: "claude" }];
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: /^Open Empty, project/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Open Atelier, project/ }));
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

describe("Dashboard Live", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("lists a blocked session first with its request, and answers it in the Attention queue", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: {
        root: {
          id: "split",
          type: "split",
          direction: "horizontal",
          children: [
            sessionLeaf({ sessionId: "s0", kind: "agent", status: "working", name: "Busy" }),
            sessionLeaf({
              sessionId: "s1",
              kind: "agent",
              status: "blocked",
              name: "Fix bug",
              attention: { tool: "Bash", command: "pnpm test", options: ["Yes"], summary: "Run tests?", capturedAt: Date.now() },
            }),
          ],
        },
        activeSessionId: "s1",
      },
    };
    const onAnswerSession = vi.fn();
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} onAnswerSession={onAnswerSession} />);

    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual([
      "Fix bug, Needs you, Alpha on This machine",
      null,
      "Busy, Working, Alpha on This machine",
    ]);
    expect(within(rows[1]).getByText("pnpm test")).toBeInTheDocument();

    await user.click(within(rows[0]).getByRole("button", { name: "Answer Fix bug" }));
    expect(onAnswerSession).toHaveBeenCalledWith("w1", "s1");
  });

  it("shows Still checking for an unreachable machine whose probe still runs", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude", remoteHost: "nas" }];
    reachabilityOverride.value = {
      unreachable: [{ host: "nas", reason: "SSH timed out" }],
      probing: ["nas"],
      retry: vi.fn(),
      lastSeenAt: {},
    };
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Still checking…" })).toBeDisabled();
  });

  it("falls back on the Attention queue when no per-session handler is given", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "blocked", name: "Fix bug" }), activeSessionId: "s1" },
    };
    const onOpenAttentionQueue = vi.fn();
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} onOpenAttentionQueue={onOpenAttentionQueue} />);
    await user.click(screen.getByRole("button", { name: "Answer Fix bug" }));
    expect(onOpenAttentionQueue).toHaveBeenCalledTimes(1);
  });

  it("focuses a session when its row is clicked", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working", name: "Busy" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("row", { name: /^Busy,/ }));
    expect(mockWorkspacesState.jumpToSession).toHaveBeenCalledWith("w1", "s1");
  });

  it("interrupts a working session by sending Esc to its pane", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working", name: "Busy" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Interrupt Busy" }));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("pty_write", { id: "s1:0", data: "\x1b" }));
  });

  it("toasts when the interrupt cannot reach the pane", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working", name: "Busy" }), activeSessionId: "s1" },
    };
    mockInvoke.mockImplementation((cmd: string) => (cmd === "pty_write" ? Promise.reject(new Error("gone")) : defaultInvoke(cmd)));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Interrupt Busy" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't interrupt Busy", expect.anything()));
  });

  it("kills a session after confirmation by closing its pane", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "idle", name: "Old" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Kill Old" }));
    await user.click(screen.getByRole("button", { name: "Kill session" }));
    expect(mockWorkspacesState.closeSession).toHaveBeenCalledWith("w1", "s1");
  });

  it("refreshes a row's name once its session is renamed (#493: name is in the signature)", () => {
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

  it("says nothing runs when no agent session is live", () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: { root: sessionLeaf({ sessionId: "s1", kind: "terminal", status: "working" }), activeSessionId: "s1" },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("Nothing running.")).toBeInTheDocument();
  });

  it("names an SSH host that cannot be reached", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Alpha", projectId: "p1", agentId: "claude", remoteHost: "nas" }];
    mockInvoke.mockImplementation((cmd: string) =>
      cmd === "read_remote_claude_account" ? Promise.reject("Connection refused") : defaultInvoke(cmd),
    );
    const onOpenMachines = vi.fn();
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} onOpenMachines={onOpenMachines} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("nas is unreachable");
    await user.click(within(alert).getByRole("button", { name: "Open Machines" }));
    expect(onOpenMachines).toHaveBeenCalledTimes(1);
  });

  it("puts the session counts in its title and links to the projects and the sidebar below it", async () => {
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
    const onFocusSidebar = vi.fn();
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} onFocusSidebar={onFocusSidebar} />);

    expect(screen.getByRole("heading", { level: 1, name: "1 needs you, 1 working" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2 projects" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "3 workspaces" }));
    expect(onFocusSidebar).toHaveBeenCalledTimes(1);
  });

  it("does not render the removed Machines, Recent activity or Projects bands", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    for (const name of ["Machines", "Recent activity", "Projects", "Running now", "Pick up where you left off", "Recently closed"]) {
      expect(screen.queryByRole("heading", { name })).not.toBeInTheDocument();
    }
    const live = screen.getByRole("heading", { level: 2, name: "Live" });
    const resume = screen.getByRole("heading", { level: 2, name: "Resume" });
    expect(live.compareDocumentPosition(resume) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("Dashboard Resume", () => {
  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
  });

  it("opens an idle workspace and never lists one with a live session", async () => {
    mockWorkspacesState.workspaces = [
      { id: "w1", name: "Idle one", projectId: "p1", agentId: "claude", lastOpenedAt: 100 },
      { id: "w2", name: "Live one", projectId: "p1", agentId: "claude", lastOpenedAt: 200 },
    ];
    mockWorkspacesState.layouts = {
      w2: { root: sessionLeaf({ sessionId: "s1", kind: "agent", status: "working" }), activeSessionId: "s1" },
    };
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByRole("button", { name: /^Open Live one/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Open Idle one/ }));
    expect(mockWorkspacesState.open).toHaveBeenCalledWith("w1");
  });

  it("turns on the Projects filter from the project count", async () => {
    mockWorkspacesState.workspaces = [{ id: "w1", name: "Idle one", projectId: "p1", agentId: "claude" }];
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "1 project" }));
    expect(within(screen.getByRole("group", { name: "Show" })).getByRole("button", { name: "Projects" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /^Open Idle one/ })).not.toBeInTheDocument();
  });

  it("lists closed workspaces across all projects, not one still alive", () => {
    mockWorkspacesState.workspaces = [{ id: "h3", name: "Alive", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.history = [
      { id: "h1", name: "Atelier session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
      { id: "h2", name: "Other project session", folder: "/repo/other", agentId: "claude", projectId: "p2", lastOpenedAt: 1000 },
      { id: "h3", name: "Alive", folder: "/repo/alive", agentId: "claude", projectId: "p1", lastOpenedAt: 3000 },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: /^Recreate Atelier session/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Recreate Other project session/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Recreate Alive/ })).not.toBeInTheDocument();
  });

  it("recreates a closed workspace, scoped to its own project, and opens it", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Gone session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
    ];
    mockWorkspacesState.create.mockResolvedValue("ws-new");
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: /^Recreate Gone session/ }));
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
    await user.click(screen.getByRole("button", { name: /^Recreate Ancient session/ }));
    await waitFor(() => expect(mockFindOrCreateProjectByFolder).toHaveBeenCalledWith("/repo/old", "claude", undefined));
    await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new"));
  });

  it("removes a closed workspace from history on Delete", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Atelier session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 2000 },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    fireEvent.keyDown(screen.getByRole("button", { name: /^Recreate Atelier session/ }), { key: "Delete" });
    expect(mockWorkspacesState.removeHistoryEntry).toHaveBeenCalledWith("h1");
  });
});

describe("Dashboard To review", () => {
  const diff = (path: string) => ({
    files: [{ path, status: "M", staged: false, hunks: [{ header: "@@", lines: [{ origin: "+", content: "x", oldLineno: null, newLineno: 1 }] }] }],
    untrackedError: null,
  });

  beforeEach(() => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    mockWorkspacesState.workspaces = [{ id: "w1", name: "home-v3", folder: "/src/a", projectId: "p1", agentId: "claude" }];
    mockWorkspacesState.layouts = {
      w1: {
        root: {
          id: "root",
          type: "split",
          direction: "horizontal",
          children: [
            sessionLeaf({ sessionId: "s1", kind: "agent", status: "working", name: "busy" }),
            sessionLeaf({ sessionId: "s2", kind: "agent", status: "idle", name: "ready", scrollbackId: "sb2", finishedAt: Date.now() - 60_000 }),
          ],
        },
        activeSessionId: "s1",
      },
    };
    mockInvoke.mockImplementation((cmd: string) => (cmd === "read_git_diff" ? Promise.resolve(diff("a.ts")) : defaultInvoke(cmd)));
  });

  it("moves a finished agent from the Live table to its own list, and counts it in the title", async () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "1 working, 1 to review" })).toBeInTheDocument();
    const list = screen.getByRole("region", { name: "To review" });
    expect(within(list).getByText("ready")).toBeInTheDocument();
    expect(within(list).getByText("Seen, not reviewed")).toBeInTheDocument();
    expect(await within(list).findByText("+1")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Live" })).queryByText("ready")).not.toBeInTheDocument();
  });

  it("lists an agent of a workspace that was not opened since the restart", () => {
    mockWorkspacesState.layouts = { w1: { root: null, activeSessionId: "" } };
    mockWorkspacesState.restorable = {
      w1: { root: { type: "leaf", kind: "agent", name: "before", scrollbackId: "sb9", finishedAt: 5 }, activeIndex: 0 },
    };
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(within(screen.getByRole("region", { name: "To review" })).getByText("before")).toBeInTheDocument();
  });

  it("shows no section when nothing finished", () => {
    mockWorkspacesState.layouts = {};
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByRole("region", { name: "To review" })).not.toBeInTheDocument();
  });

  it("reviews in the folder that changed", async () => {
    const onReviewFinished = vi.fn();
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} onReviewFinished={onReviewFinished} />);
    await screen.findByText("+1");
    await user.click(screen.getByRole("button", { name: "Review ready" }));
    expect(onReviewFinished).toHaveBeenCalledWith(expect.objectContaining({ scrollbackId: "sb2" }), "/src/a");
  });

  it("reads the folder again on Try again", async () => {
    let answers = false;
    mockInvoke.mockImplementation((cmd: string) =>
      cmd !== "read_git_diff" ? defaultInvoke(cmd) : answers ? Promise.resolve(diff("a.ts")) : Promise.reject(new Error("no")),
    );
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(await screen.findByText("Could not read the changes")).toBeInTheDocument();
    answers = true;
    await user.click(screen.getByRole("button", { name: "Try again ready" }));
    expect(await screen.findByText("+1")).toBeInTheDocument();
  });

  it("moves the focus to the title when the last entry leaves", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Dismiss ready" }));
    expect(mockWorkspacesState.clearFinished).toHaveBeenCalledWith([expect.objectContaining({ workspaceId: "w1", scrollbackId: "sb2" })]);
    mockWorkspacesState.layouts = {};
    rerender(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });
});

describe("Dashboard files changed by two agents", () => {
  it("warns above the live sessions, and opens the comparison of the pair", async () => {
    mockProjectsState.projects = [{ id: "p1", name: "storefront" }];
    mockWorkspacesState.workspaces = ["a", "b"].map((id) => ({ id, name: `Agent ${id}`, folder: `/${id}`, projectId: "p1", agentId: "claude" }));
    mockWorkspacesState.layouts = Object.fromEntries(
      ["a", "b"].map((id) => [id, { root: sessionLeaf({ sessionId: id, kind: "agent", status: "idle" }), activeSessionId: id }]),
    );
    useSharedChanges.setState({ byPair: {}, ignored: {}, dismissed: {} });
    const answer = { base: "a".repeat(40), leftBranch: null, rightBranch: null, files: [{ leftPath: "a.ts", rightPath: "a.ts", overlaps: true }] };
    mockInvoke.mockImplementation((cmd: string) => (cmd === "read_shared_changes" ? Promise.resolve(answer) : defaultInvoke(cmd)));
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    const compare = await screen.findByRole("button", { name: "Compare Agent a and Agent b" });
    const live = screen.getByRole("heading", { name: /^Live/ });
    expect(compare.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(compare);
    expect(DEFAULT_PROPS.onCompare).toHaveBeenCalledWith("a", "b", answer.base);
    await user.click(screen.getByRole("button", { name: /^Dismiss the warning/ }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });
});
