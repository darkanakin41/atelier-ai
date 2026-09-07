import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Workspace } from "@/store/workspaces";

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const { mockUpdateLaunchDefaults, mockProjects, mockSettings } = vi.hoisted(() => ({
  mockUpdateLaunchDefaults: vi.fn(),
  mockProjects: [] as { id: string; launchDefaults?: unknown }[],
  mockSettings: { defaultLaunchOptions: undefined as unknown },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { updateLaunchDefaults: typeof mockUpdateLaunchDefaults }) => unknown) =>
    sel({ updateLaunchDefaults: mockUpdateLaunchDefaults }),
}));

vi.mock("@/store/projects", () => ({
  useProjects: (sel: (s: { projects: typeof mockProjects }) => unknown) => sel({ projects: mockProjects }),
}));

vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: typeof mockSettings) => unknown) => sel(mockSettings),
}));

import { WorkspaceLaunchDefaultsDialog } from "./WorkspaceLaunchDefaultsDialog";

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
  mockUpdateLaunchDefaults.mockClear();
  mockProjects.length = 0;
  mockSettings.defaultLaunchOptions = undefined;
});

describe("WorkspaceLaunchDefaultsDialog", () => {
  it("does not render dialog content when closed", () => {
    render(<WorkspaceLaunchDefaultsDialog workspace={makeWorkspace()} open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByText("Launch defaults")).not.toBeInTheDocument();
  });

  it("seeds the model select from the workspace's existing launch defaults", () => {
    render(
      <WorkspaceLaunchDefaultsDialog
        workspace={makeWorkspace({ launchDefaults: { model: "opus" } })}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Opus")).toBeInTheDocument();
  });

  it("shows Plan mode toggle for an agent that supports it, and saves edits via updateLaunchDefaults", async () => {
    const onOpenChange = vi.fn();
    render(
      <WorkspaceLaunchDefaultsDialog workspace={makeWorkspace()} open={true} onOpenChange={onOpenChange} />,
    );

    fireEvent.click(screen.getByText("Plan mode"));
    fireEvent.change(screen.getByPlaceholderText("--append-system-prompt …"), {
      target: { value: "--verbose" },
    });
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateLaunchDefaults).toHaveBeenCalledWith("ws-1", { planMode: true, extraArgs: "--verbose" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("hides Plan mode toggle for an agent that doesn't support it", () => {
    render(
      <WorkspaceLaunchDefaultsDialog
        workspace={makeWorkspace({ agentId: "codex" })}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.queryByText("Plan mode")).not.toBeInTheDocument();
  });

  it("discards unsaved edits when the dialog is closed and reopened", async () => {
    const workspace = makeWorkspace();
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <WorkspaceLaunchDefaultsDialog workspace={workspace} open={true} onOpenChange={onOpenChange} />,
    );

    fireEvent.click(screen.getByText("Plan mode"));
    rerender(<WorkspaceLaunchDefaultsDialog workspace={workspace} open={false} onOpenChange={onOpenChange} />);
    rerender(<WorkspaceLaunchDefaultsDialog workspace={workspace} open={true} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateLaunchDefaults).toHaveBeenCalledWith("ws-1", {});
  });

  it("changing the model select and saving persists the new model", async () => {
    const user = userEvent.setup();
    render(<WorkspaceLaunchDefaultsDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />);

    await user.click(screen.getByRole("combobox"));
    await user.click(screen.getByRole("option", { name: "Opus" }));
    fireEvent.click(screen.getByText("Save"));

    await Promise.resolve();
    expect(mockUpdateLaunchDefaults).toHaveBeenCalledWith("ws-1", { model: "opus" });
  });

  it("shows a From project badge when the workspace has no launch-defaults override", () => {
    mockProjects.push({ id: "p1", launchDefaults: { planMode: true } });
    render(
      <WorkspaceLaunchDefaultsDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />,
    );
    expect(screen.getByText("From project")).toBeInTheDocument();
  });

  it("does not show a From project badge once the workspace overrides the field", () => {
    mockProjects.push({ id: "p1", launchDefaults: { planMode: true } });
    render(
      <WorkspaceLaunchDefaultsDialog
        workspace={makeWorkspace({ launchDefaults: { planMode: false } })}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.queryByText("From project")).not.toBeInTheDocument();
  });

  it("shows a From global defaults badge when neither the workspace nor the project override the field", () => {
    mockProjects.push({ id: "p1" });
    mockSettings.defaultLaunchOptions = { planMode: true };
    render(
      <WorkspaceLaunchDefaultsDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />,
    );
    expect(screen.getByText("From global defaults")).toBeInTheDocument();
  });

  it("prefers the project's value over the global default when both are set", () => {
    mockProjects.push({ id: "p1", launchDefaults: { planMode: true } });
    mockSettings.defaultLaunchOptions = { planMode: false };
    render(
      <WorkspaceLaunchDefaultsDialog workspace={makeWorkspace()} open={true} onOpenChange={vi.fn()} />,
    );
    expect(screen.getByText("From project")).toBeInTheDocument();
    expect(screen.queryByText("From global defaults")).not.toBeInTheDocument();
  });

  it("does not show a From global defaults badge once the workspace overrides the field", () => {
    mockSettings.defaultLaunchOptions = { planMode: true };
    render(
      <WorkspaceLaunchDefaultsDialog
        workspace={makeWorkspace({ launchDefaults: { planMode: false } })}
        open={true}
        onOpenChange={vi.fn()}
      />,
    );
    expect(screen.queryByText("From global defaults")).not.toBeInTheDocument();
  });
});
