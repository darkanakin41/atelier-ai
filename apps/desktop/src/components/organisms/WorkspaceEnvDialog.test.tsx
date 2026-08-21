import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { Workspace } from "@/store/workspaces";

const { mockUpdateConfig } = vi.hoisted(() => ({
  mockUpdateConfig: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { updateConfig: typeof mockUpdateConfig }) => unknown) =>
    sel({ updateConfig: mockUpdateConfig }),
}));

import { WorkspaceEnvDialog } from "./WorkspaceEnvDialog";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "Test Workspace",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mockUpdateConfig.mockClear();
});

describe("WorkspaceEnvDialog", () => {
  it("does not render dialog content when closed", () => {
    render(<WorkspaceEnvDialog workspace={makeWorkspace()} open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Environment variables")).not.toBeInTheDocument();
  });

  it("seeds rows from the workspace's existing env", () => {
    render(
      <WorkspaceEnvDialog
        workspace={makeWorkspace({ env: { API_KEY: "secret" } })}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByDisplayValue("API_KEY")).toBeInTheDocument();
    expect(screen.getByDisplayValue("secret")).toBeInTheDocument();
  });

  it("adds a new row on 'Add variable' and saves it via updateConfig", async () => {
    const onOpenChange = vi.fn();
    render(<WorkspaceEnvDialog workspace={makeWorkspace()} open={true} onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByText("Add variable"));
    fireEvent.change(screen.getByLabelText("Environment variable 1 name"), { target: { value: "FOO" } });
    fireEvent.change(screen.getByLabelText("Environment variable 1 value"), { target: { value: "bar" } });
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateConfig).toHaveBeenCalledWith("ws-1", { env: { FOO: "bar" }, setup: undefined, run: undefined });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("preserves the workspace's setup/run commands when saving env-only edits", async () => {
    const onOpenChange = vi.fn();
    render(
      <WorkspaceEnvDialog
        workspace={makeWorkspace({ setup: "npm install", run: "npm run dev" })}
        open={true}
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.click(screen.getByText("Add variable"));
    fireEvent.change(screen.getByLabelText("Environment variable 1 name"), { target: { value: "FOO" } });
    fireEvent.change(screen.getByLabelText("Environment variable 1 value"), { target: { value: "bar" } });
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateConfig).toHaveBeenCalledWith("ws-1", {
      env: { FOO: "bar" },
      setup: "npm install",
      run: "npm run dev",
    });
  });

  it("removes a row when its delete button is clicked", async () => {
    const onOpenChange = vi.fn();
    render(
      <WorkspaceEnvDialog
        workspace={makeWorkspace({ env: { A: "1", B: "2" } })}
        open={true}
        onOpenChange={onOpenChange}
      />,
    );

    fireEvent.click(screen.getAllByRole("button", { name: "Remove variable" })[0]);
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateConfig).toHaveBeenCalledWith("ws-1", { env: { B: "2" }, setup: undefined, run: undefined });
  });

  it("drops rows with a blank key on save", async () => {
    render(
      <WorkspaceEnvDialog workspace={makeWorkspace({ env: { A: "1" } })} open={true} onOpenChange={vi.fn()} />,
    );

    fireEvent.change(screen.getByDisplayValue("A"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateConfig).toHaveBeenCalledWith("ws-1", { env: {}, setup: undefined, run: undefined });
  });
});
