import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { screen, within, fireEvent, waitFor, act } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const mockOpenDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mockOpenDialog }));

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { toastSuccess, toastError } = vi.hoisted(() => ({ toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

const mockRemoteBrowsePaths = vi.hoisted(() => ({ paths: {} as Record<string, string[]>, record: vi.fn() }));
vi.mock("@/store/remoteBrowsePaths", () => ({
  useRemoteBrowsePaths: (sel: (s: typeof mockRemoteBrowsePaths) => unknown) => sel(mockRemoteBrowsePaths),
}));

const mockRevealWorkspacePanelTab = vi.hoisted(() => vi.fn());
vi.mock("@/lib/workspacePanelTab", () => ({ revealWorkspacePanelTab: mockRevealWorkspacePanelTab }));

type MockProject = {
  id: string;
  name: string;
  host?: string;
  folders: string[];
  defaultAgentId: string;
  launchDefaults?: { model?: string; planMode?: boolean; extraArgs?: string };
};
const mockProjectsState = vi.hoisted(() => ({
  projects: [] as MockProject[],
  rename: vi.fn(),
  update: vi.fn(),
  addFolder: vi.fn(),
  removeFolder: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: typeof mockProjectsState) => unknown) => sel(mockProjectsState),
}));

type MockWorkspace = { id: string; name: string; folder: string; projectId: string };
type MockSnapshot = { id: string; name: string; folder: string; agentId: string; remoteHost?: string; projectId?: string; lastOpenedAt: number };
const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as MockWorkspace[],
  history: [] as MockSnapshot[],
  layouts: {} as Record<string, unknown>,
  create: vi.fn(),
  open: vi.fn(),
  addSession: vi.fn(),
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

import { ProjectScreen } from "./ProjectScreen";
import { useAgentAvailability } from "@/store/agentAvailability";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";
import { useSnippets } from "@/store/snippets";

beforeEach(() => {
  vi.resetAllMocks();
  useAgentAvailability.setState({ availability: {}, checked: false });
  useSshHosts.setState({ hosts: [] });
  useSettings.setState({ defaultLaunchOptions: undefined });
  mockProjectsState.projects = [
    { id: "p1", name: "Atelier", folders: ["/repo/atelier"], defaultAgentId: "claude" },
  ];
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.history = [];
  mockWorkspacesState.layouts = {};
  mockWorkspacesState.create.mockResolvedValue("ws-new");
});

const DEFAULT_PROPS = { projectId: "p1", onClose: vi.fn(), onBackToDashboard: vi.fn(), onOpenWorkspace: vi.fn(), onLaunchWorkspace: vi.fn() };

const showTab = (name: "Overview" | "Workspaces" | "Defaults") =>
  fireEvent.click(screen.getByRole("button", { name }));

describe("ProjectScreen", () => {
  it("shows a not-found state for an unknown project id", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} projectId="missing" />);
    expect(screen.getByText("This project no longer exists — it may have been deleted.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("goes back from the not-found state", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} projectId="missing" />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalled();
  });

  it("renders the project's name, host, and folders", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Project name")).not.toBeInTheDocument();
    expect(screen.getByText("This machine")).toBeInTheDocument();
    expect(screen.getByText("/repo/atelier")).toBeInTheDocument();
  });

  it("exposes the project name as the screen's h1 and labels each section as an h2", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
    showTab("Workspaces");
    expect(screen.getByRole("heading", { level: 2, name: /Workspaces/ })).toBeInTheDocument();
    showTab("Overview");
    expect(screen.getByRole("heading", { level: 2, name: "Folders" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Recent" })).toBeInTheDocument();
    showTab("Defaults");
    expect(screen.getByRole("heading", { level: 2, name: "Default agent" })).toBeInTheDocument();
  });

  it("renders the Danger zone heading in the full destructive token for contrast", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    const heading = screen.getByRole("heading", { level: 2, name: "Danger zone" });
    expect(heading).toHaveClass("text-destructive");
    expect(heading).not.toHaveClass("text-destructive/80");
  });

  it("shows the remote host instead of 'This machine' when the project has one", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Remote", host: "myhost", folders: [], defaultAgentId: "claude" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    expect(screen.getByText("myhost")).toBeInTheDocument();
  });

  it("calls onClose when Back is clicked", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalled();
  });

  it("calls onClose on Escape", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("renames the project on blur when the name changed", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Rename project" }));
    const input = screen.getByLabelText("Project name");
    await user.clear(input);
    await user.type(input, "Renamed");
    fireEvent.blur(input);
    expect(mockProjectsState.rename).toHaveBeenCalledWith("p1", "Renamed");
  });

  it("only reveals the name input after clicking Rename project, and focuses it", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    expect(screen.queryByLabelText("Project name")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rename project" }));
    const input = screen.getByLabelText("Project name");
    expect(input).toHaveValue("Atelier");
    expect(input).toHaveFocus();
    expect(screen.queryByRole("heading", { level: 1, name: "Atelier" })).not.toBeInTheDocument();
  });

  it("cancels renaming on Escape without saving or closing the screen", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Rename project" }));
    const input = screen.getByLabelText("Project name");
    await user.clear(input);
    await user.type(input, "Discarded");
    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByLabelText("Project name")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
    expect(mockProjectsState.rename).not.toHaveBeenCalled();
    expect(DEFAULT_PROPS.onClose).not.toHaveBeenCalled();
  });

  it("saves the new name on Enter and leaves edit mode", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Rename project" }));
    const input = screen.getByLabelText("Project name");
    await user.clear(input);
    await user.type(input, "New Name");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(mockProjectsState.rename).toHaveBeenCalledWith("p1", "New Name");
    expect(screen.queryByLabelText("Project name")).not.toBeInTheDocument();
  });

  it("does not call rename on Enter when the name is unchanged", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Rename project" }));
    fireEvent.keyDown(screen.getByLabelText("Project name"), { key: "Enter" });

    expect(mockProjectsState.rename).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 1, name: "Atelier" })).toBeInTheDocument();
  });

  it("adds a folder via the dialog", async () => {
    mockOpenDialog.mockResolvedValue("/repo/new-folder");
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(screen.getByText("Add folder…"));
    await waitFor(() => expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "/repo/new-folder"));
  });

  it("removes a folder with no workspaces using it directly, without a confirmation dialog", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(screen.getByRole("button", { name: "Remove /repo/atelier" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(mockProjectsState.removeFolder).toHaveBeenCalledWith("p1", "/repo/atelier");
    expect(mockProjectsState.update).not.toHaveBeenCalled();
  });

  it("warns before removing a folder still used by workspaces, and removes it on confirm", async () => {
    mockWorkspacesState.workspaces = [
      { id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" },
      { id: "ws-2", name: "Second", folder: "/repo/atelier", projectId: "p1" },
    ];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    fireEvent.click(screen.getByRole("button", { name: "Remove /repo/atelier" }));
    expect(mockProjectsState.removeFolder).not.toHaveBeenCalled();
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(screen.getByText("2 workspaces still use this folder. Remove it anyway?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mockProjectsState.removeFolder).toHaveBeenCalledWith("p1", "/repo/atelier"));
  });

  it("does not remove a folder still used by workspaces when the warning is cancelled", async () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    fireEvent.click(screen.getByRole("button", { name: "Remove /repo/atelier" }));
    expect(await screen.findByText("1 workspace still uses this folder. Remove it anyway?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockProjectsState.removeFolder).not.toHaveBeenCalled();
  });

  it("clears the project's host when its last folder is removed, reviving the local-vs-host choice", async () => {
    mockProjectsState.projects = [{ id: "p1", name: "Remote", host: "prod", folders: ["/remote/one"], defaultAgentId: "claude" }];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(screen.getByRole("button", { name: "Remove /remote/one" }));
    await waitFor(() => expect(mockProjectsState.removeFolder).toHaveBeenCalledWith("p1", "/remote/one"));
    expect(mockProjectsState.update).toHaveBeenCalledWith("p1", { host: undefined });
  });

  it("does not clear the host when removing a folder that isn't the last one", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Remote", host: "prod", folders: ["/remote/one", "/remote/two"], defaultAgentId: "claude" },
    ];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(screen.getByRole("button", { name: "Remove /remote/one" }));
    await waitFor(() => expect(mockProjectsState.removeFolder).toHaveBeenCalledWith("p1", "/remote/one"));
    expect(mockProjectsState.update).not.toHaveBeenCalledWith("p1", { host: undefined });
  });

  it("lists workspaces belonging to the project and calls onOpenWorkspace when clicked", async () => {
    mockWorkspacesState.workspaces = [
      { id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" },
      { id: "ws-2", name: "Other project ws", folder: "/repo/other", projectId: "p2" },
    ];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    expect(screen.getByText("Main")).toBeInTheDocument();
    expect(screen.queryByText("Other project ws")).not.toBeInTheDocument();
    await user.click(screen.getByText("Main"));
    expect(DEFAULT_PROPS.onOpenWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("renders Import workspace next to New workspace in the Workspaces section (#275)", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    expect(screen.getByRole("button", { name: "Import workspace" })).toBeInTheDocument();
    expect(screen.getByText("New workspace")).toBeInTheDocument();
  });

  it("disables Delete project while it has workspaces", () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    expect(screen.getByText("Delete project").closest("button")).toBeDisabled();
  });

  it("shows the disabled reason as visible helper text under Delete project, wired via aria-describedby (#487)", () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    const button = screen.getByText("Delete project").closest("button")!;
    const hint = screen.getByText("Move or delete this project's workspaces first");
    expect(hint).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-describedby", hint.id);
  });

  it("hides the disabled-reason helper text once Delete project is enabled", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    expect(screen.queryByText("Move or delete this project's workspaces first")).not.toBeInTheDocument();
    expect(screen.getByText("Delete project").closest("button")).not.toHaveAttribute("aria-describedby");
  });

  it("clicking Delete project opens a confirmation dialog instead of deleting immediately", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Delete project"));
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(mockProjectsState.remove).not.toHaveBeenCalled();
  });

  it("says that the snippets of the project stay", async () => {
    useSnippets.setState({ snippets: [{ id: "s1", name: "Review", text: "x", projectId: "p1", createdAt: 0 }], loaded: true });
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Delete project"));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Its snippets stay, for all projects.");
    useSnippets.setState({ snippets: [] });
  });

  it("deletes the project, toasts success, and closes once the dialog is confirmed", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Delete project"));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(mockProjectsState.remove).toHaveBeenCalledWith("p1");
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    await waitFor(() => expect(DEFAULT_PROPS.onClose).toHaveBeenCalled());
  });

  it("cancelling the dialog does not delete the project", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Delete project"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(mockProjectsState.remove).not.toHaveBeenCalled();
    expect(DEFAULT_PROPS.onClose).not.toHaveBeenCalled();
  });

  it("toasts an error and does not close when deletion fails", async () => {
    mockProjectsState.remove.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Delete project"));
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(DEFAULT_PROPS.onClose).not.toHaveBeenCalled();
  });

  it("does not delete and toasts an error if a workspace was added to the project while the confirmation dialog was open", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Delete project"));
    mockWorkspacesState.workspaces = [{ id: "ws-race", name: "Race", folder: "/repo/atelier", projectId: "p1" }];
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(mockProjectsState.remove).not.toHaveBeenCalled();
    expect(DEFAULT_PROPS.onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(toastError).toHaveBeenCalled());
  });

  it("seeds the new-workspace agent picker with the project's current default agent each time the form is opened (#340)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    const agentGroup = () => screen.getByRole("radiogroup", { name: "AGENT" });
    expect(within(agentGroup()).getByRole("radio", { name: "Claude Code" })).toHaveAttribute("aria-checked", "true");

    // Close the form, then change the project's default agent while
    // ProjectScreen stays mounted — a stale-at-mount useState initialiser
    // would otherwise keep offering "Claude Code" for the rest of its life.
    await user.click(screen.getByText("New workspace"));
    mockProjectsState.projects = [{ id: "p1", name: "Atelier", folders: ["/repo/atelier"], defaultAgentId: "codex" }];
    rerender(<ProjectScreen {...DEFAULT_PROPS} />);

    await user.click(screen.getByText("New workspace"));
    expect(within(agentGroup()).getByRole("radio", { name: "Codex" })).toHaveAttribute("aria-checked", "true");
  });

  it("shows a From global defaults badge in the project's own launch defaults editor (#507)", async () => {
    useSettings.setState({ defaultLaunchOptions: { planMode: true } });
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    await user.click(screen.getByText("Launch defaults"));
    expect(screen.getByText("From global defaults")).toBeInTheDocument();
  });

  it("summarises an explicit \"no model\" launch default as \"no model\", not \"default\" (#507)", () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/atelier"], defaultAgentId: "claude", launchDefaults: { model: "" } },
    ];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    expect(screen.getByText("no model")).toBeInTheDocument();
  });

  it("shows a context menu with per-workspace actions when its '…' button is clicked (#339)", async () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" }];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByRole("button", { name: "Main actions" }));
    expect(await screen.findByText("Launch defaults…")).toBeInTheDocument();
    expect(screen.getByText("Move to project…")).toBeInTheDocument();
  });

  it("associates the FOLDER and AGENT labels with their controls, and the section heading with the default-agent picker", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);

    showTab("Defaults");
    expect(screen.getByRole("radiogroup", { name: "Default agent" })).toBeInTheDocument();

    showTab("Workspaces");
    await user.click(screen.getByText("New workspace"));
    expect(screen.getByRole("combobox", { name: "FOLDER" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "AGENT" })).toBeInTheDocument();
  });

  it("creates a workspace scoped to the project's folder list and opens it", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    await user.click(screen.getByRole("combobox", { name: "FOLDER" }));
    await user.click(await screen.findByRole("option", { name: "/repo/atelier" }));

    const nameInput = screen.getByLabelText("NAME");
    await user.clear(nameInput);
    await user.type(nameInput, "My Workspace");

    await user.click(screen.getByText("Launch"));

    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "My Workspace",
        folder: "/repo/atelier",
        agentId: "claude",
        remoteHost: undefined,
        projectId: "p1",
      }),
    );
    await waitFor(() => expect(DEFAULT_PROPS.onLaunchWorkspace).toHaveBeenCalledWith("ws-new"));
  });

  it("prefills the folder and name when the project has exactly one folder", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    expect(screen.getByLabelText("NAME")).toHaveValue("atelier");
    await user.click(screen.getByText("Launch"));

    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith(expect.objectContaining({ folder: "/repo/atelier", name: "atelier" })),
    );
  });

  it("explains why Launch is disabled when no folder is picked yet", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/a", "/repo/b"], defaultAgentId: "claude" },
    ];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    const launch = screen.getByRole("button", { name: "Launch" });
    expect(launch).toBeDisabled();
    expect(launch).toHaveAccessibleDescription("Pick a folder");
  });

  it("explains why Launch is disabled when the name is blank", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    await user.clear(screen.getByLabelText("NAME"));
    expect(screen.getByRole("button", { name: "Launch" })).toHaveAccessibleDescription("Name the workspace");
  });

  it("toasts the failure with a Retry action and keeps the form open when creating the workspace fails", async () => {
    mockWorkspacesState.create.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    await user.click(screen.getByText("Launch"));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Couldn't create workspace",
        expect.objectContaining({ description: "disk full", action: expect.objectContaining({ label: "Retry" }) }),
      ),
    );
    expect(DEFAULT_PROPS.onLaunchWorkspace).not.toHaveBeenCalled();
    expect(screen.getByLabelText("NAME")).toBeInTheDocument();
  });

  it("retries the workspace creation from the toast's Retry action and launches it", async () => {
    mockWorkspacesState.create.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    await user.click(screen.getByText("Launch"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());

    await act(async () => toastError.mock.calls[0][1].action.onClick());

    await waitFor(() => expect(DEFAULT_PROPS.onLaunchWorkspace).toHaveBeenCalledWith("ws-new"));
    expect(mockWorkspacesState.create).toHaveBeenCalledTimes(2);
  });

  it("does nothing on Retry once the new-workspace form was closed", async () => {
    mockWorkspacesState.create.mockRejectedValueOnce(new Error("disk full"));
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    await user.click(screen.getByText("Launch"));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    fireEvent.keyDown(screen.getByLabelText("NAME"), { key: "Escape" });

    await act(async () => toastError.mock.calls[0][1].action.onClick());

    expect(mockWorkspacesState.create).toHaveBeenCalledTimes(1);
    expect(DEFAULT_PROPS.onLaunchWorkspace).not.toHaveBeenCalled();
  });

  it("does not overwrite an already-chosen folder and name when the form is closed and reopened", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    const nameInput = screen.getByLabelText("NAME");
    await user.clear(nameInput);
    await user.type(nameInput, "Custom");
    await user.click(screen.getByText("New workspace"));
    expect(screen.queryByLabelText("NAME")).not.toBeInTheDocument();
    await user.click(screen.getByText("New workspace"));

    expect(screen.getByLabelText("NAME")).toHaveValue("Custom");
    await user.click(screen.getByText("Launch"));
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith(
        expect.objectContaining({ folder: "/repo/atelier", name: "Custom" }),
      ),
    );
  });

  it("does not prefill the folder or name when the project has several folders", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/a", "/repo/b"], defaultAgentId: "claude" },
    ];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");

    await user.click(screen.getByText("New workspace"));
    expect(screen.getByLabelText("NAME")).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "FOLDER" })).toHaveTextContent("Pick a folder…");
  });

  it("closes the new-workspace form on Escape without leaving the project screen (#352)", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    await user.click(screen.getByText("New workspace"));
    expect(screen.getByLabelText("NAME")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByLabelText("NAME"), { key: "Escape" });
    expect(screen.queryByLabelText("NAME")).not.toBeInTheDocument();
    expect(DEFAULT_PROPS.onClose).not.toHaveBeenCalled();
  });

  it("moves focus into the new-workspace form on open, so an immediate Escape reaches it (#352)", async () => {
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    await user.click(screen.getByText("New workspace"));
    expect(screen.getByLabelText("NAME")).toHaveFocus();
  });

  it("shows a recent-history hint when there is no recent history for the project", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByText("Workspaces you open show up here.")).toBeInTheDocument();
  });

  it("lists only history entries belonging to this project", () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Old Session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 1000 },
      { id: "h2", name: "Other Project Session", folder: "/repo/other", agentId: "claude", projectId: "p2", lastOpenedAt: 1000 },
    ];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByText("Old Session")).toBeInTheDocument();
    expect(screen.queryByText("Other Project Session")).not.toBeInTheDocument();
  });

  it("recreates a deleted workspace from history, scoped to this project, and opens it", async () => {
    mockWorkspacesState.history = [
      { id: "h1", name: "Old Session", folder: "/repo/atelier", agentId: "claude", projectId: "p1", lastOpenedAt: 1000 },
    ];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(screen.getByText("Old Session"));
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "Old Session",
        folder: "/repo/atelier",
        agentId: "claude",
        remoteHost: undefined,
        projectId: "p1",
      }),
    );
    await waitFor(() => expect(DEFAULT_PROPS.onOpenWorkspace).toHaveBeenCalledWith("ws-new"));
  });

  it("shows an inline add-folder button instead of a folder picker when the project has no folders", async () => {
    mockOpenDialog.mockResolvedValue("/repo/picked");
    mockProjectsState.projects = [{ id: "p1", name: "Empty", folders: [], defaultAgentId: "claude" }];
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    await user.click(screen.getByText("New workspace"));
    await user.click(screen.getByRole("button", { name: "Add a folder…" }));
    await waitFor(() => expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "/repo/picked"));
  });

  it("selects the newly added folder in the new-workspace form once picked from the inline button", async () => {
    mockOpenDialog.mockResolvedValue("/repo/picked");
    mockProjectsState.projects = [{ id: "p1", name: "Empty", folders: [], defaultAgentId: "claude" }];
    const user = userEvent.setup();
    const { rerender } = render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    await user.click(screen.getByText("New workspace"));
    await user.click(screen.getByRole("button", { name: "Add a folder…" }));
    await waitFor(() => expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "/repo/picked"));

    mockProjectsState.projects = [{ id: "p1", name: "Empty", folders: ["/repo/picked"], defaultAgentId: "claude" }];
    rerender(<ProjectScreen {...DEFAULT_PROPS} />);

    expect(screen.getByRole("combobox", { name: "FOLDER" })).toBeInTheDocument();
    expect(screen.getByLabelText("NAME")).toHaveValue("picked");
  });

  it("shows an empty-folders hint when the project has no folders", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Empty", folders: [], defaultAgentId: "claude" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByText("No folders yet. Add the repo you want the agent to work in.")).toBeInTheDocument();
  });

  it("shows an empty-workspaces hint when the project has no workspaces", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Workspaces");
    expect(screen.getByText("No workspaces yet — a workspace is one folder plus one agent.")).toBeInTheDocument();
  });

  it("hides the empty-workspaces hint once a workspace exists", () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", name: "Main", folder: "/repo/atelier", projectId: "p1" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    expect(screen.queryByText("No workspaces yet — a workspace is one folder plus one agent.")).not.toBeInTheDocument();
  });

  it("offers a local folder and a per-host folder choice when the project has no folders and no host yet", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Empty", folders: [], defaultAgentId: "claude" }];
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByText("Add local folder…")).toBeInTheDocument();
    expect(screen.getByText("Add folder on prod…")).toBeInTheDocument();
  });

  it("does not offer the local-vs-host choice once the project already has a folder", () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.queryByText("Add folder on prod…")).not.toBeInTheDocument();
  });

  it("picking a host for the first folder sets the project's host and adds the chosen folder", async () => {
    mockProjectsState.projects = [{ id: "p1", name: "Empty", folders: [], defaultAgentId: "claude" }];
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    mockInvoke.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    await user.click(screen.getByText("Add folder on prod…"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("remote_ls", { host: "prod", path: "~" }));

    await user.click(screen.getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(mockProjectsState.update).toHaveBeenCalledWith("p1", { host: "prod" }));
    expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "~");
  });

  it("opens the SSH host dialog for the current remote host from the folder picker's error state", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Remote", host: "prod", folders: ["/remote/one"], defaultAgentId: "claude" },
    ];
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    mockInvoke.mockRejectedValue(new Error("Connection refused"));
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    await user.click(screen.getByText("Add folder…"));
    await screen.findByText("Can't reach prod.");

    await user.click(screen.getByRole("button", { name: "Edit host…" }));
    expect(await screen.findByRole("dialog")).toHaveTextContent("Edit machine");
  });

  it("toasts and keeps the folder picker open when adding the remote folder fails", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Remote", host: "prod", folders: ["/remote/one"], defaultAgentId: "claude" },
    ];
    mockProjectsState.addFolder.mockRejectedValueOnce(new Error("disk full"));
    mockInvoke.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    await user.click(screen.getByText("Add folder…"));
    await user.click(await screen.findByRole("button", { name: "Use this folder" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("Couldn't add folder", { description: "disk full" }),
    );
    expect(screen.getByRole("button", { name: "Use this folder" })).toBeInTheDocument();
  });

  it("adds a second folder to an already-remote project without re-persisting its host", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Remote", host: "prod", folders: ["/remote/one"], defaultAgentId: "claude" },
    ];
    mockInvoke.mockResolvedValue([]);
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    await user.click(screen.getByText("Add folder…"));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("remote_ls", { host: "prod", path: "~" }));

    await user.click(screen.getByRole("button", { name: "Use this folder" }));
    await waitFor(() => expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "~"));
    expect(mockProjectsState.update).not.toHaveBeenCalled();
  });
});

describe("ProjectScreen git repo awareness", () => {
  it("shows the branch and dirty-count badge for a local git folder", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_repo_info") {
        return Promise.resolve({ isRepo: true, branch: "main", dirtyCount: 2, worktrees: [] });
      }
      return Promise.resolve(undefined);
    });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(await screen.findByTitle("Branch: main")).toHaveTextContent("main");
    expect(screen.getByTitle("2 uncommitted files")).toHaveTextContent("2");
  });

  it("does not probe git info for a remote project's folders", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Remote", host: "prod", folders: ["/remote/one"], defaultAgentId: "claude" },
    ];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await waitFor(() => expect(screen.getByText("/remote/one")).toBeInTheDocument());
    expect(mockInvoke).not.toHaveBeenCalledWith("read_git_repo_info", expect.anything());
  });

  it("explains why git badges/shortcuts are absent for a remote project's folders", () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Remote", host: "prod", folders: ["/remote/one"], defaultAgentId: "claude" },
    ];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByText("Git details unavailable for remote projects.")).toBeInTheDocument();
  });

  it("does not show the remote-git explanation for a remote project with no folders yet", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Remote", host: "prod", folders: [], defaultAgentId: "claude" }];
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.queryByText("Git details unavailable for remote projects.")).not.toBeInTheDocument();
  });

  it("does not show the remote-git explanation for a local project", async () => {
    mockInvoke.mockResolvedValue({ isRepo: false, branch: null, dirtyCount: 0, worktrees: [] });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await waitFor(() => expect(screen.getByText("/repo/atelier")).toBeInTheDocument());
    expect(screen.queryByText("Git details unavailable for remote projects.")).not.toBeInTheDocument();
  });

  it("does not offer to add worktrees when none are reported", async () => {
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/repo/atelier" }));
    expect(screen.queryByText(/Also add/)).not.toBeInTheDocument();
  });

  it("offers to add worktrees not already tracked as project folders, deduped across folders", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/atelier", "/repo/other"], defaultAgentId: "claude" },
    ];
    mockInvoke.mockImplementation((cmd: string, args: { folder: string }) => {
      if (cmd !== "read_git_repo_info") return Promise.resolve(undefined);
      if (args.folder === "/repo/atelier") {
        return Promise.resolve({
          isRepo: true,
          branch: "main",
          dirtyCount: 0,
          worktrees: [
            { path: "/repo/atelier-wt", branch: "feature-x" },
            { path: "/repo/other", branch: "already-tracked" },
          ],
        });
      }
      return Promise.resolve({
        isRepo: true,
        branch: "already-tracked",
        dirtyCount: 0,
        worktrees: [{ path: "/repo/atelier-wt", branch: "feature-x" }],
      });
    });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(await screen.findByText("Also add 1 worktree as workspaces")).toBeInTheDocument();
  });

  it("pluralizes the bulk-add label for more than one addable worktree", async () => {
    mockInvoke.mockResolvedValue({
      isRepo: true,
      branch: "main",
      dirtyCount: 0,
      worktrees: [
        { path: "/repo/atelier-wt-a", branch: "feature-a" },
        { path: "/repo/atelier-wt-b", branch: "feature-b" },
      ],
    });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(await screen.findByText("Also add 2 worktrees as workspaces")).toBeInTheDocument();
  });

  it("adds each detected worktree as both a project folder and a new workspace", async () => {
    mockInvoke.mockImplementation((cmd: string, args: { folder: string }) => {
      if (cmd === "read_git_repo_info" && args.folder === "/repo/atelier") {
        return Promise.resolve({
          isRepo: true,
          branch: "main",
          dirtyCount: 0,
          worktrees: [{ path: "/repo/atelier-wt", branch: "feature-x" }],
        });
      }
      return Promise.resolve(undefined);
    });
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(await screen.findByText("Also add 1 worktree as workspaces"));
    await waitFor(() => expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "/repo/atelier-wt"));
    expect(mockWorkspacesState.create).toHaveBeenCalledWith({
      name: "feature-x",
      folder: "/repo/atelier-wt",
      agentId: "claude",
      remoteHost: undefined,
      projectId: "p1",
    });
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Added 1 worktree workspace"));
  });

  it("opens the folder's workspace and scopes the Git Panel to it when the badge is clicked", async () => {
    mockWorkspacesState.workspaces = [{ id: "ws-1", name: "Atelier", folder: "/repo/atelier", projectId: "p1" }];
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 1, worktrees: [] });
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    await user.click(await screen.findByRole("button", { name: /Git Panel/ }));

    expect(mockRevealWorkspacePanelTab).toHaveBeenCalledWith("ws-1", "git", "/repo/atelier");
    expect(DEFAULT_PROPS.onOpenWorkspace).toHaveBeenCalledWith("ws-1");
  });

  it("keeps the badge non-interactive when no workspace is backed by that folder", async () => {
    mockWorkspacesState.workspaces = [];
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 1, worktrees: [] });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    await screen.findByTitle("Branch: main");
    expect(screen.queryByRole("button", { name: /Git Panel/ })).not.toBeInTheDocument();
  });

  it("matches a workspace whose secondary root is this folder, not just its primary folder", async () => {
    mockProjectsState.projects = [
      { id: "p1", name: "Atelier", folders: ["/repo/atelier", "/repo/secondary"], defaultAgentId: "claude" },
    ];
    mockWorkspacesState.workspaces = [
      { id: "ws-1", name: "Atelier", folder: "/repo/atelier", projectId: "p1", folders: ["/repo/atelier", "/repo/secondary"] } as unknown as MockWorkspace,
    ];
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");

    const buttons = await screen.findAllByRole("button", { name: /Git Panel/ });
    expect(buttons).toHaveLength(2);
    await user.click(buttons[1]);

    expect(mockRevealWorkspacePanelTab).toHaveBeenCalledWith("ws-1", "git", "/repo/secondary");
  });

  it("falls back to the worktree's basename as the workspace name when it has no branch", async () => {
    mockInvoke.mockImplementation((cmd: string, args: { folder: string }) => {
      if (cmd === "read_git_repo_info" && args.folder === "/repo/atelier") {
        return Promise.resolve({
          isRepo: true,
          branch: "main",
          dirtyCount: 0,
          worktrees: [{ path: "/repo/detached-wt", branch: null }],
        });
      }
      return Promise.resolve(undefined);
    });
    const user = userEvent.setup();
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    await user.click(await screen.findByText("Also add 1 worktree as workspaces"));
    await waitFor(() =>
      expect(mockWorkspacesState.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: "detached-wt", folder: "/repo/detached-wt" }),
      ),
    );
  });
});

describe("ProjectScreen tabs", () => {
  it("defaults to the Overview tab", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: "Folders" })).toBeInTheDocument();
    expect(screen.queryByText("New workspace")).not.toBeInTheDocument();
  });

  it("shows folders and recent history on the Overview tab", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: "Folders" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Recent" })).toBeInTheDocument();
    expect(screen.getByText("/repo/atelier")).toBeInTheDocument();
  });

  it("shows the default agent and danger zone on the Defaults tab", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Defaults");
    expect(screen.getByRole("button", { name: "Defaults" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: "Default agent" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Danger zone" })).toBeInTheDocument();
  });

  it("switches between tabs by click", () => {
    render(<ProjectScreen {...DEFAULT_PROPS} />);

    showTab("Overview");
    expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Workspaces" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { level: 2, name: "Folders" })).toBeInTheDocument();

    showTab("Defaults");
    expect(screen.getByRole("button", { name: "Defaults" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 2, name: "Danger zone" })).toBeInTheDocument();

    showTab("Workspaces");
    expect(screen.getByRole("button", { name: "Workspaces" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("New workspace")).toBeInTheDocument();
  });

  it("marks a folder whose repo can't be read as unknown and keeps the other folders' badges", async () => {
    mockProjectsState.projects = [{ ...mockProjectsState.projects[0], folders: ["/repo/broken", "/repo/good"] }];
    mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
      if (cmd !== "read_git_repo_info") return Promise.resolve(undefined);
      return args?.folder === "/repo/broken"
        ? Promise.reject(new Error("corrupt"))
        : Promise.resolve({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    });
    render(<ProjectScreen {...DEFAULT_PROPS} />);
    showTab("Overview");
    expect(await screen.findByTitle("Branch: main")).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Couldn't read git details" })).toHaveLength(1);
  });
});

it("opens on the defaults when asked to set up the check", () => {
  render(<ProjectScreen {...DEFAULT_PROPS} initialTab="settings" />);
  expect(screen.getByRole("textbox", { name: "Command" })).toBeInTheDocument();
});
