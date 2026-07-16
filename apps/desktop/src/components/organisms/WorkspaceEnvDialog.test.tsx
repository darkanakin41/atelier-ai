import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockUpdateEnv } = vi.hoisted(() => ({
  mockUpdateEnv: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { updateEnv: typeof mockUpdateEnv }) => unknown) =>
    sel({ updateEnv: mockUpdateEnv }),
}));

import { WorkspaceEnvDialog } from "./WorkspaceEnvDialog";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "Test Workspace",
    folder: "/home/user/project",
    agentId: "claude",
    createdAt: Date.now(),
    sessionCount: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mockUpdateEnv.mockClear();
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

  it("adds a new row on 'Add variable' and saves it via updateEnv", async () => {
    const onOpenChange = vi.fn();
    render(<WorkspaceEnvDialog workspace={makeWorkspace()} open={true} onOpenChange={onOpenChange} />);

    fireEvent.click(screen.getByText("Add variable"));
    fireEvent.change(screen.getByLabelText("Environment variable 1 name"), { target: { value: "FOO" } });
    fireEvent.change(screen.getByLabelText("Environment variable 1 value"), { target: { value: "bar" } });
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateEnv).toHaveBeenCalledWith("ws-1", { FOO: "bar" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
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

    fireEvent.click(screen.getAllByTitle("Remove variable")[0]);
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateEnv).toHaveBeenCalledWith("ws-1", { B: "2" });
  });

  it("drops rows with a blank key on save", async () => {
    render(
      <WorkspaceEnvDialog workspace={makeWorkspace({ env: { A: "1" } })} open={true} onOpenChange={vi.fn()} />,
    );

    fireEvent.change(screen.getByDisplayValue("A"), { target: { value: "" } });
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateEnv).toHaveBeenCalledWith("ws-1", {});
  });
});
