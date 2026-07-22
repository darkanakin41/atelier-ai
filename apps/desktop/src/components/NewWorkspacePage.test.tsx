import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Connection } from "@atelier/shared";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select/Tabs rely on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockClient = vi.hoisted(() => ({
  getConnections: vi.fn(),
  // BoardView (rendered by BoardDraftPanel on the Board tab) calls these.
  listTickets: vi.fn(),
  getTicket: vi.fn(),
}));

vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { client: typeof mockClient }) => unknown) => sel({ client: mockClient }),
}));

const mockWorkspaces = vi.hoisted(() => ({
  state: {
    workspaces: [] as Array<{ id: string; pinned?: boolean }>,
    history: [] as unknown[],
    layouts: {} as Record<string, unknown>,
    create: vi.fn(),
    open: vi.fn(),
    createBoard: vi.fn(),
    updateBoardQuery: vi.fn(),
    removeHistoryEntry: vi.fn(),
    clearHistory: vi.fn(),
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspaces.state) => unknown) => sel(mockWorkspaces.state),
    { getState: () => mockWorkspaces.state },
  ),
}));

const mockSettings = vi.hoisted(() => ({
  state: {
    defaultAgentId: "claude" as string,
    defaultLaunchOptions: {} as Record<string, unknown>,
  },
}));

vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof mockSettings.state) => unknown) => sel(mockSettings.state),
}));

const mockOpen = vi.hoisted(() => vi.fn());
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpen }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { NewWorkspacePage } from "./NewWorkspacePage";
import { useAgentAvailability } from "@/store/agentAvailability";

const conn = (over: Partial<Connection> = {}): Connection => ({
  id: "conn1",
  name: "My GitLab",
  provider: "gitlab",
  baseUrl: "https://gitlab.example.com",
  createdAt: "2024-01-01",
  updatedAt: "2024-01-01",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockClient.getConnections.mockResolvedValue([conn()]);
  mockClient.listTickets.mockResolvedValue({ tickets: [], isLast: true, nextPageToken: undefined });
  mockClient.getTicket.mockResolvedValue(null);
  mockWorkspaces.state.workspaces = [];
  mockWorkspaces.state.history = [];
  mockWorkspaces.state.layouts = {};
  mockWorkspaces.state.create.mockResolvedValue("ws-new");
  mockOpen.mockResolvedValue("/home/user/my-project");
  mockInvoke.mockResolvedValue([]);
  useAgentAvailability.setState({ availability: {}, checked: false });
});

describe("NewWorkspacePage", () => {
  it("shows the Workbench tab by default with its form and LAUNCH button", () => {
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    // Workbench form fields are visible by default (NAME field + LAUNCH button)
    expect(screen.getByLabelText("NAME")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "LAUNCH" })).toBeInTheDocument();
    // The board connection picker is not in the default (Workbench) tab.
    expect(screen.queryByLabelText(/connection/i)).not.toBeInTheDocument();
  });

  it("Board tab shows the connection picker and renders the board draft form on pick", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("tab", { name: /board/i }));

    await waitFor(() =>
      expect(screen.getByLabelText(/connection/i)).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "My GitLab" }));

    // BoardView draft renders the board name input and the Scope query rail.
    await waitFor(() =>
      expect(screen.getByLabelText("Board name")).toBeInTheDocument(),
    );
    expect(screen.getByText("Scope")).toBeInTheDocument();
  });

  it("Board tab shows the add-connection hint when there are no connections", async () => {
    mockClient.getConnections.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("tab", { name: /board/i }));

    await waitFor(() =>
      expect(screen.getByText(/add one in Settings/i)).toBeInTheDocument(),
    );
  });

  it("Workbench LAUNCH creates the workspace and opens it (happy path)", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /pick folder/i }));
    await waitFor(() =>
      expect(screen.getByText("/home/user/my-project")).toBeInTheDocument(),
    );

    const nameInput = screen.getByLabelText("NAME");
    await user.clear(nameInput);
    await user.type(nameInput, "My Workspace");

    await user.click(screen.getByRole("button", { name: "LAUNCH" }));

    await waitFor(() =>
      expect(mockWorkspaces.state.create).toHaveBeenCalledWith({
        name: "My Workspace",
        folder: "/home/user/my-project",
        agentId: "claude",
        remoteHost: undefined,
        launchDefaults: {},
      }),
    );
    await waitFor(() =>
      expect(mockWorkspaces.state.open).toHaveBeenCalledWith("ws-new"),
    );
  });

  it("adds and removes secondary folders, forwarding survivors to create() on submit", async () => {
    const user = userEvent.setup();
    mockOpen
      .mockResolvedValueOnce("/home/user/my-project")
      .mockResolvedValueOnce("/home/user/frontend")
      .mockResolvedValueOnce("/home/user/backend");
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /pick folder/i }));
    await waitFor(() => expect(screen.getByText("/home/user/my-project")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /add folder/i }));
    await waitFor(() => expect(screen.getByText("/home/user/frontend")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: /add folder/i }));
    await waitFor(() => expect(screen.getByText("/home/user/backend")).toBeInTheDocument());

    await user.click(screen.getByTitle("Remove /home/user/frontend"));
    expect(screen.queryByText("/home/user/frontend")).not.toBeInTheDocument();
    expect(screen.getByText("/home/user/backend")).toBeInTheDocument();

    const nameInput = screen.getByLabelText("NAME");
    await user.clear(nameInput);
    await user.type(nameInput, "My Workspace");
    await user.click(screen.getByRole("button", { name: "LAUNCH" }));

    await waitFor(() =>
      expect(mockWorkspaces.state.create).toHaveBeenCalledWith(
        expect.objectContaining({ folder: "/home/user/my-project", folders: ["/home/user/backend"] }),
      ),
    );
  });

  it("does not include folders in create() when no secondary folders were added", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /pick folder/i }));
    await waitFor(() => expect(screen.getByText("/home/user/my-project")).toBeInTheDocument());
    const nameInput = screen.getByLabelText("NAME");
    await user.clear(nameInput);
    await user.type(nameInput, "My Workspace");
    await user.click(screen.getByRole("button", { name: "LAUNCH" }));

    await waitFor(() =>
      expect(mockWorkspaces.state.create).toHaveBeenCalledWith(
        expect.not.objectContaining({ folders: expect.anything() }),
      ),
    );
  });

  it("hides the secondary folders control when a remote machine is selected", async () => {
    mockInvoke.mockImplementation((cmd: string) =>
      cmd === "read_ssh_hosts"
        ? Promise.resolve([{ alias: "prod", hostname: "10.0.0.1" }])
        : Promise.resolve([]),
    );
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(screen.getByText("SECONDARY FOLDERS")).toBeInTheDocument();

    const machineSelect = screen.getAllByRole("combobox")[0];
    await user.click(machineSelect);
    await user.click(await screen.findByRole("option", { name: /prod/i }));

    expect(screen.queryByText("SECONDARY FOLDERS")).not.toBeInTheDocument();
  });

  it("LAUNCH with no folder picked does not create a workspace", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    const nameInput = screen.getByLabelText("NAME");
    await user.type(nameInput, "Just a name");

    const launch = screen.getByRole("button", { name: "LAUNCH" });
    expect(launch).toBeDisabled();
    await user.click(launch);

    expect(mockWorkspaces.state.create).not.toHaveBeenCalled();
  });

  it("cancelling the folder picker (non-string result) leaves folder/name unchanged", async () => {
    mockOpen.mockResolvedValue(null);
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /pick folder/i }));

    expect(screen.getByLabelText("NAME")).toHaveValue("");
    expect(screen.getByRole("button", { name: /pick folder/i })).toBeInTheDocument();
    expect(mockWorkspaces.state.create).not.toHaveBeenCalled();
  });

  it("grays out an agent whose binary isn't installed, with a not-installed label", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    const agentSelect = screen.getAllByRole("combobox")[1];
    await user.click(agentSelect);

    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    expect(opencodeOption).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("option", { name: "Claude Code" })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("clicking a grayed-out agent option does not change the selected agent", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    const agentSelect = screen.getAllByRole("combobox")[1];
    expect(agentSelect).toHaveTextContent("Claude Code");
    await user.click(agentSelect);
    const opencodeOption = await screen.findByRole("option", { name: /OpenCode \(not installed\)/i });
    await user.click(opencodeOption);

    expect(agentSelect).toHaveTextContent("Claude Code");
  });

  it("Launch defaults toggle is hidden by default and reveals LaunchControls on click", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    // LaunchControls is hidden — Model label not yet in DOM
    expect(screen.queryByText("Model")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /launch defaults/i }));

    expect(screen.getByText("Model")).toBeInTheDocument();
    expect(screen.getByText("Extra arguments")).toBeInTheDocument();
  });

  it("Launch defaults toggle re-hides LaunchControls on second click", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    const toggle = screen.getByRole("button", { name: /launch defaults/i });
    await user.click(toggle);
    expect(screen.getByText("Model")).toBeInTheDocument();

    await user.click(toggle);
    expect(screen.queryByText("Model")).not.toBeInTheDocument();
  });

  it("launchDefaults changed via LaunchControls are forwarded to create()", async () => {
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    // Open LaunchControls and pick Sonnet
    await user.click(screen.getByRole("button", { name: /launch defaults/i }));
    await user.click(screen.getByRole("combobox", { name: /model/i }));
    await user.click(screen.getByRole("option", { name: "Sonnet" }));

    // Pick folder and fill name, then submit
    await user.click(screen.getByRole("button", { name: /pick folder/i }));
    await waitFor(() => expect(screen.getByText("/home/user/my-project")).toBeInTheDocument());
    const nameInput = screen.getByLabelText("NAME");
    await user.clear(nameInput);
    await user.type(nameInput, "My Workspace");

    await user.click(screen.getByRole("button", { name: "LAUNCH" }));

    await waitFor(() =>
      expect(mockWorkspaces.state.create).toHaveBeenCalledWith(
        expect.objectContaining({ launchDefaults: { model: "sonnet", planMode: undefined, extraArgs: undefined } }),
      ),
    );
  });

  it("shows an error banner and retries read_ssh_hosts when dismissed", async () => {
    const user = userEvent.setup();
    mockInvoke.mockImplementation((cmd: string) =>
      cmd === "read_ssh_hosts" ? Promise.reject(new Error("boom")) : Promise.resolve([]),
    );
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(/failed to load remote machines/i);

    mockInvoke.mockImplementation((cmd: string) =>
      cmd === "read_ssh_hosts" ? Promise.resolve([{ alias: "prod", hostname: "10.0.0.1" }]) : Promise.resolve([]),
    );
    await user.click(screen.getByRole("button", { name: "Dismiss error" }));

    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    const machineSelect = screen.getAllByRole("combobox")[0];
    await user.click(machineSelect);
    expect(await screen.findByRole("option", { name: /prod/i })).toBeInTheDocument();
  });

  it("switching MACHINE clears the picked folder and name", async () => {
    mockInvoke.mockImplementation((cmd: string) =>
      cmd === "read_ssh_hosts"
        ? Promise.resolve([{ alias: "prod", hostname: "10.0.0.1" }])
        : Promise.resolve([]),
    );
    const user = userEvent.setup();
    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: /pick folder/i }));
    const nameInput = screen.getByLabelText("NAME");
    await waitFor(() => expect(nameInput).toHaveValue("my-project"));

    // The MACHINE select is the first combobox in the Workbench form.
    const machineSelect = screen.getAllByRole("combobox")[0];
    await user.click(machineSelect);
    await user.click(await screen.findByRole("option", { name: /prod/i }));

    // Switching machine resets the picked folder: the local pick is gone and the
    // remote picker is shown instead, so the previously derived name no longer holds.
    expect(screen.queryByText("/home/user/my-project")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Remote folder path")).toBeInTheDocument();
    expect(nameInput).not.toHaveValue("my-project");
  });

  it("shows a pin icon in the Recent list for a pinned workspace", () => {
    mockWorkspaces.state.workspaces = [{ id: "ws-1", pinned: true }];
    mockWorkspaces.state.history = [{
      id: "ws-1",
      type: "workbench",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      lastOpenedAt: 1000,
    }];

    const { container } = render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(container.querySelector(".lucide-pin")).toBeInTheDocument();
  });

  it("does not show a pin icon in the Recent list for an unpinned workspace", () => {
    mockWorkspaces.state.workspaces = [{ id: "ws-1", pinned: false }];
    mockWorkspaces.state.history = [{
      id: "ws-1",
      type: "workbench",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      lastOpenedAt: 1000,
    }];

    const { container } = render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(container.querySelector(".lucide-pin")).not.toBeInTheDocument();
  });

  it("does not show a Clear button when history is empty", () => {
    mockWorkspaces.state.history = [];

    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
  });

  it("shows a Clear button when history has entries, and calls clearHistory on click", async () => {
    const user = userEvent.setup();
    mockWorkspaces.state.history = [{
      id: "ws-1",
      type: "workbench",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      lastOpenedAt: 1000,
    }];

    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));

    expect(mockWorkspaces.state.clearHistory).toHaveBeenCalledTimes(1);
  });

  it("calls removeHistoryEntry with the entry's id when its dismiss button is clicked", async () => {
    const user = userEvent.setup();
    mockWorkspaces.state.history = [{
      id: "ws-1",
      type: "workbench",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      lastOpenedAt: 1000,
    }];

    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    await user.click(screen.getByLabelText("Remove My Project from recent history"));

    expect(mockWorkspaces.state.removeHistoryEntry).toHaveBeenCalledWith("ws-1");
    expect(mockWorkspaces.state.open).not.toHaveBeenCalled();
  });

  it("shows the first-run hint when there are no workspaces and no history", () => {
    mockWorkspaces.state.workspaces = [];
    mockWorkspaces.state.history = [];

    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Configure it in Settings" })).toBeInTheDocument();
  });

  it("forwards onOpenSettings to the first-run hint's Configure button", async () => {
    mockWorkspaces.state.workspaces = [];
    mockWorkspaces.state.history = [];
    const onOpenSettings = vi.fn();
    const user = userEvent.setup();

    render(<NewWorkspacePage onOpenSettings={onOpenSettings} />);

    await user.click(screen.getByRole("button", { name: "Configure it in Settings" }));

    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("hides the first-run hint when a workspace already exists", () => {
    mockWorkspaces.state.workspaces = [{ id: "ws-1" }];
    mockWorkspaces.state.history = [];

    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Configure it in Settings" })).not.toBeInTheDocument();
  });

  it("hides the first-run hint when history already has entries", () => {
    mockWorkspaces.state.workspaces = [];
    mockWorkspaces.state.history = [{
      id: "ws-1",
      type: "workbench",
      name: "My Project",
      folder: "/home/user/project",
      agentId: "claude",
      lastOpenedAt: 1000,
    }];

    render(<NewWorkspacePage onOpenSettings={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Configure it in Settings" })).not.toBeInTheDocument();
  });
});
