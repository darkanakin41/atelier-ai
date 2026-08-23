import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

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
  create: vi.fn(),
  open: vi.fn(),
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: typeof mockWorkspacesState) => unknown) => sel(mockWorkspacesState),
}));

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

beforeEach(() => {
  vi.clearAllMocks();
  mockProjectsState.projects = [];
  mockProjectsState.create.mockResolvedValue("p-new");
  mockWorkspacesState.workspaces = [];
  mockExtractDroppedFolderPaths.mockReset().mockReturnValue([]);
  mockOpenFoldersAsWorkspaces.mockReset().mockResolvedValue([]);
  toastError.mockReset();
  useSshHosts.setState({ hosts: [] });
  useSettings.setState({ defaultAgentId: "claude" });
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
    await user.click(screen.getByRole("button", { name: "Open a folder..." }));
    expect(DEFAULT_PROPS.onOpenFolder).toHaveBeenCalledTimes(1);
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
    await user.click(screen.getByRole("button", { name: "Open a folder" }));
    expect(DEFAULT_PROPS.onOpenFolder).toHaveBeenCalledTimes(1);
  });

  it("renders a card for each project with its workspace count and agents", () => {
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
    mockWorkspacesState.workspaces = [{ id: "w1", projectId: "p1", agentId: "claude" }];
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

  it("does nothing on drop when the extracted folder list is empty", async () => {
    mockExtractDroppedFolderPaths.mockReturnValue([]);
    const { container } = render(<Dashboard {...DEFAULT_PROPS} />);
    const root = container.firstChild as Element;

    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["Files"]) });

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
