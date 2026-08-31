import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";

const { mockRead } = vi.hoisted(() => ({ mockRead: vi.fn() }));
vi.mock("@/lib/atelierConfig", () => ({ readAtelierConfig: mockRead }));

type MockWorkspace = {
  id: string;
  env?: Record<string, string>;
  setup?: string;
  run?: string;
  configMigrated?: boolean;
};

const mockWorkspaces = vi.hoisted(() => ({
  state: {
    workspaces: [] as MockWorkspace[],
    updateConfig: vi.fn(),
    envEditRequest: {} as Record<string, number>,
  },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: Object.assign(
    (sel: (s: typeof mockWorkspaces.state) => unknown) => sel(mockWorkspaces.state),
    { getState: () => mockWorkspaces.state },
  ),
}));

import { WorkspaceConfigPanel } from "./WorkspaceConfigPanel";

function setWorkspace(ws: MockWorkspace) {
  mockWorkspaces.state.workspaces = [ws];
}

beforeEach(() => {
  mockRead.mockReset();
  mockRead.mockResolvedValue({});
  mockWorkspaces.state.updateConfig = vi.fn().mockResolvedValue(undefined);
  mockWorkspaces.state.workspaces = [];
  mockWorkspaces.state.envEditRequest = {};
});

describe("WorkspaceConfigPanel", () => {
  it("renders nothing when the workspace is not found", () => {
    const { container } = render(
      <WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("shows an empty state when no run command is configured", () => {
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    expect(screen.getByText(/no setup or run command yet/i)).toBeInTheDocument();
  });

  it("renders Setup and Run buttons and env vars when configured", () => {
    setWorkspace({
      id: "ws-1",
      configMigrated: true,
      setup: "npm install",
      run: "npm run dev",
      env: { FOO: "bar" },
    });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Setup" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(screen.getByText(/FOO=/)).toBeInTheDocument();
  });

  it("renders only the Run button when setup is not configured", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, run: "npm run dev" });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Setup" })).not.toBeInTheDocument();
  });

  it("calls onRun with the run command when the Run button is clicked", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, run: "npm run dev" });
    const onRun = vi.fn();
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={onRun} />);
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(onRun).toHaveBeenCalledWith("Run", "npm run dev");
  });

  it("collapses and expands the section", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, run: "npm run dev" });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    const header = screen.getByRole("button", { name: "Workspace config" });
    fireEvent.click(header);
    expect(screen.queryByRole("button", { name: "Run" })).not.toBeInTheDocument();
    fireEvent.click(header);
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("exposes aria-expanded on the header and points aria-controls at the panel's id", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, run: "npm run dev" });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    const header = screen.getByRole("button", { name: "Workspace config" });
    expect(header).toHaveAttribute("aria-expanded", "true");

    const panelId = header.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    expect(document.getElementById(panelId!)).toBeInTheDocument();

    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(header).not.toHaveAttribute("aria-controls");
    expect(document.getElementById(panelId!)).not.toBeInTheDocument();
  });

  it("enters edit mode, adds an env var, edits both commands, and saves them", async () => {
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /configure/i }));

    fireEvent.click(screen.getByRole("button", { name: /add variable/i }));
    fireEvent.change(screen.getByLabelText(/variable name/i), { target: { value: "FOO" } });
    fireEvent.change(screen.getByLabelText(/variable value/i), { target: { value: "bar" } });

    fireEvent.change(screen.getByLabelText(/setup command/i), { target: { value: "npm install" } });
    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "npm run dev" } });

    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(mockWorkspaces.state.updateConfig).toHaveBeenCalledWith("ws-1", {
        env: { FOO: "bar" },
        setup: "npm install",
        run: "npm run dev",
      }),
    );
  });

  it("trims whitespace, drops empty commands, and skips rows with an empty key on save", async () => {
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /configure/i }));

    fireEvent.click(screen.getByRole("button", { name: /add variable/i }));
    fireEvent.change(screen.getByLabelText(/variable value/i), { target: { value: "orphan" } });
    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "  npm run dev  " } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(mockWorkspaces.state.updateConfig).toHaveBeenCalledWith("ws-1", {
        env: {},
        setup: undefined,
        run: "npm run dev",
      }),
    );
  });

  it("removes an env row", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, env: { FOO: "bar" } });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(screen.getByLabelText(/variable name/i)).toHaveValue("FOO");

    fireEvent.click(screen.getByRole("button", { name: "Remove variable" }));
    expect(screen.queryByLabelText(/variable name/i)).not.toBeInTheDocument();
  });

  it("shows an error and stays in edit mode when the save fails", async () => {
    mockWorkspaces.state.updateConfig = vi.fn().mockRejectedValueOnce(new Error("disk full"));
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /configure/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "npm run dev" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText(/couldn't save: disk full/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/run command/i)).toBeInTheDocument();
  });

  it("cancels editing without saving", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, run: "npm run dev" });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));

    fireEvent.change(screen.getByLabelText(/run command/i), { target: { value: "make dev" } });
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(mockWorkspaces.state.updateConfig).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Run" })).toBeInTheDocument();
  });

  it("migrates a legacy .atelier/config.json once when unmigrated", async () => {
    mockRead.mockResolvedValue({ setup: "npm install", run: "npm run dev" });
    setWorkspace({ id: "ws-1", env: { FOO: "bar" } });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);

    await waitFor(() => expect(mockRead).toHaveBeenCalledWith("/repo"));
    await waitFor(() =>
      expect(mockWorkspaces.state.updateConfig).toHaveBeenCalledWith("ws-1", {
        env: { FOO: "bar" },
        setup: "npm install",
        run: "npm run dev",
      }),
    );
  });

  it("expands and enters edit mode when envEditRequest bumps for this workspace (#334)", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, env: { FOO: "bar" } });
    const { rerender } = render(
      <WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />,
    );
    const header = screen.getByRole("button", { name: "Workspace config" });
    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "false");

    mockWorkspaces.state.envEditRequest = { "ws-1": 1 };
    rerender(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);

    expect(header).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText(/variable name/i)).toHaveValue("FOO");
  });

  it("does not false-trigger edit mode when switching to a workspace whose own envEditRequest counter happens to differ", () => {
    mockWorkspaces.state.workspaces = [
      { id: "ws-1", configMigrated: true, run: "npm run dev" },
      { id: "ws-2", configMigrated: true, run: "npm run build" },
    ];
    mockWorkspaces.state.envEditRequest = { "ws-1": 0, "ws-2": 3 };
    const { rerender } = render(
      <WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />,
    );

    rerender(<WorkspaceConfigPanel workspaceId="ws-2" folder="/other" onRun={vi.fn()} />);
    expect(screen.queryByLabelText(/variable name/i)).not.toBeInTheDocument();
  });

  it("does not read the legacy config when already migrated", () => {
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it("does not read the legacy config for a remote workspace, even when unmigrated (#416)", () => {
    setWorkspace({ id: "ws-1" });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" remoteHost="myserver" onRun={vi.fn()} />);
    expect(mockRead).not.toHaveBeenCalled();
  });

  it("warns that env vars are visible via the remote host's process list (#416)", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, env: { FOO: "bar" } });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" remoteHost="myserver" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(screen.getByText(/visible to other users on a shared host/i)).toBeInTheDocument();
  });

  it("does not show the remote-visibility warning for a local workspace", () => {
    setWorkspace({ id: "ws-1", configMigrated: true, env: { FOO: "bar" } });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(screen.queryByText(/visible to other users on a shared host/i)).not.toBeInTheDocument();
  });

  it("renders and allows editing env vars for a remote workspace (#416)", async () => {
    setWorkspace({ id: "ws-1", configMigrated: true, env: { FOO: "bar" } });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" remoteHost="myserver" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    expect(screen.getByLabelText(/variable name/i)).toHaveValue("FOO");

    fireEvent.click(screen.getByRole("button", { name: /add variable/i }));
    const nameInputs = screen.getAllByLabelText(/variable name/i);
    fireEvent.change(nameInputs[nameInputs.length - 1], { target: { value: "BAZ" } });
    const valueInputs = screen.getAllByLabelText(/variable value/i);
    fireEvent.change(valueInputs[valueInputs.length - 1], { target: { value: "qux" } });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(mockWorkspaces.state.updateConfig).toHaveBeenCalledWith("ws-1", {
        env: { FOO: "bar", BAZ: "qux" },
        setup: undefined,
        run: undefined,
      }),
    );
  });

  it("shows an inline error and blocks save for a remote workspace env key that isn't a valid shell identifier (#422)", () => {
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" remoteHost="myserver" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /configure/i }));

    fireEvent.click(screen.getByRole("button", { name: /add variable/i }));
    fireEvent.change(screen.getByLabelText(/variable name/i), { target: { value: "FOO BAR" } });
    fireEvent.change(screen.getByLabelText(/variable value/i), { target: { value: "x" } });

    expect(screen.getByText(/invalid for remote/i)).toBeInTheDocument();
    expect(screen.getByText(/FOO BAR/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(mockWorkspaces.state.updateConfig).not.toHaveBeenCalled();
  });

  it("does not validate env key shape for a local workspace", () => {
    setWorkspace({ id: "ws-1", configMigrated: true });
    render(<WorkspaceConfigPanel workspaceId="ws-1" folder="/repo" onRun={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /configure/i }));

    fireEvent.click(screen.getByRole("button", { name: /add variable/i }));
    fireEvent.change(screen.getByLabelText(/variable name/i), { target: { value: "FOO BAR" } });
    fireEvent.change(screen.getByLabelText(/variable value/i), { target: { value: "x" } });

    expect(screen.queryByText(/invalid for remote/i)).not.toBeInTheDocument();
  });
});
