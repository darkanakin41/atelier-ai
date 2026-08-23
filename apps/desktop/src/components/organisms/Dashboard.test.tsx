import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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

type MockWorkspace = { id: string; projectId: string; agentId: string };
const mockWorkspacesState = vi.hoisted(() => ({
  workspaces: [] as MockWorkspace[],
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
}));

import { Dashboard } from "./Dashboard";
import { useSshHosts } from "@/store/sshHosts";
import { useSettings } from "@/store/settings";

beforeEach(() => {
  vi.clearAllMocks();
  mockProjectsState.projects = [];
  mockProjectsState.create.mockResolvedValue("p-new");
  mockWorkspacesState.workspaces = [];
  useSshHosts.setState({ hosts: [] });
  useSettings.setState({ defaultAgentId: "claude" });
});

const DEFAULT_PROPS = { onOpenProject: vi.fn(), onOpenFolder: vi.fn() };

describe("Dashboard", () => {
  it("shows a first-run hint when there are no projects", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("Open a folder to get started.")).toBeInTheDocument();
  });

  it("calls onOpenFolder when the Open a folder button is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByRole("button", { name: "Open a folder" }));
    expect(DEFAULT_PROPS.onOpenFolder).toHaveBeenCalledTimes(1);
  });

  it("renders an h1 heading", () => {
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByRole("heading", { level: 1, name: "Dashboard" })).toBeInTheDocument();
  });

  it("hides the first-run hint when a project exists", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.queryByText("Open a folder to get started.")).not.toBeInTheDocument();
  });

  it("renders a card for each project with its workspace count and agents", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    mockWorkspacesState.workspaces = [
      { id: "w1", projectId: "p1", agentId: "claude" },
      { id: "w2", projectId: "p1", agentId: "opencode" },
    ];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("Atelier")).toBeInTheDocument();
    expect(screen.getByText("2 workspaces")).toBeInTheDocument();
    expect(screen.getByText("Claude Code, OpenCode")).toBeInTheDocument();
  });

  it("shows singular 'workspace' for a count of 1", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    mockWorkspacesState.workspaces = [{ id: "w1", projectId: "p1", agentId: "claude" }];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("1 workspace")).toBeInTheDocument();
  });

  it("shows 0 workspaces for a project with none", () => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    render(<Dashboard {...DEFAULT_PROPS} />);
    expect(screen.getByText("0 workspaces")).toBeInTheDocument();
  });

  it("calls onOpenProject when a project card is clicked", async () => {
    mockProjectsState.projects = [{ id: "p1", name: "Atelier" }];
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("Atelier"));
    expect(DEFAULT_PROPS.onOpenProject).toHaveBeenCalledWith("p1");
  });

  it("associates the MACHINE and DEFAULT AGENT labels with their controls", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));

    expect(screen.getByRole("combobox", { name: "MACHINE" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "DEFAULT AGENT" })).toBeInTheDocument();
  });

  it("creates a local project and opens it", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "My Project");
    await user.click(screen.getByText("Create"));
    await waitFor(() =>
      expect(mockProjectsState.create).toHaveBeenCalledWith({ name: "My Project", host: undefined, defaultAgentId: "claude" }),
    );
    await waitFor(() => expect(DEFAULT_PROPS.onOpenProject).toHaveBeenCalledWith("p-new"));
  });

  it("creates a remote project when an SSH host is selected", async () => {
    useSshHosts.setState({ hosts: [{ alias: "prod", hostname: "10.0.0.1" }] });
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    await user.type(screen.getByLabelText("NAME"), "Remote Project");

    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /prod/i }));

    await user.click(screen.getByText("Create"));
    await waitFor(() =>
      expect(mockProjectsState.create).toHaveBeenCalledWith({ name: "Remote Project", host: "prod", defaultAgentId: "claude" }),
    );
  });

  it("disables Create until a name is entered", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...DEFAULT_PROPS} />);
    await user.click(screen.getByText("New project"));
    expect(screen.getByText("Create")).toBeDisabled();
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
});
