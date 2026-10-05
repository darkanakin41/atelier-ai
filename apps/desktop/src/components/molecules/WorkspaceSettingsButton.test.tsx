import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";
import { Settings2 } from "lucide-react";
import { renderWithTooltip } from "@/test/renderWithProviders";

const { mockUpdateAgent, mockTogglePin, mockToggleMute, mockRevealPanel, mockRequestEnvEdit, mockRename, mockDeleteWorkspace } = vi.hoisted(() => ({
  mockRename: vi.fn(() => Promise.resolve()),
  mockDeleteWorkspace: vi.fn(() => Promise.resolve()),
  mockUpdateAgent: vi.fn(),
  mockTogglePin: vi.fn(),
  mockToggleMute: vi.fn(),
  mockRevealPanel: vi.fn(),
  mockRequestEnvEdit: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: {
      updateAgent: typeof mockUpdateAgent;
      togglePin: typeof mockTogglePin;
      toggleMute: typeof mockToggleMute;
      revealPanel: typeof mockRevealPanel;
      requestEnvEdit: typeof mockRequestEnvEdit;
      rename: typeof mockRename;
    }) => unknown,
  ) =>
    sel({
      rename: mockRename,
      updateAgent: mockUpdateAgent,
      togglePin: mockTogglePin,
      toggleMute: mockToggleMute,
      revealPanel: mockRevealPanel,
      requestEnvEdit: mockRequestEnvEdit,
    }),
}));

vi.mock("@/lib/useDeleteWorkspace", () => ({ useDeleteWorkspace: () => mockDeleteWorkspace }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { WorkspaceSettingsButton } from "./WorkspaceSettingsButton";
import { useAgentAvailability } from "@/store/agentAvailability";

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
  vi.clearAllMocks();
  useAgentAvailability.setState({ availability: {}, checked: false });
});

describe("WorkspaceSettingsButton", () => {
  it("opens the workspace context menu on click", async () => {
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    fireEvent.click(screen.getByRole("button", { name: "Workspace settings" }));

    expect(await screen.findByText("Environment…")).toBeInTheDocument();
    expect(screen.getByText("Launch defaults…")).toBeInTheDocument();
    expect(screen.getByText("Move to project…")).toBeInTheDocument();
  });

  it("marks the trigger as a menu popup", () => {
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);
    expect(screen.getByRole("button", { name: "Workspace settings" })).toHaveAttribute("aria-haspopup", "menu");
  });

  it("forwards onOpen to the underlying context menu", async () => {
    const onOpen = vi.fn();
    render(
      <WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" onOpen={onOpen} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Workspace settings" }));
    fireEvent.click(await screen.findByText("Environment…"));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("shows a tooltip with the given text when tooltip is provided", async () => {
    const user = (await import("@testing-library/user-event")).default.setup();
    renderWithTooltip(
      <WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" tooltip="Workspace settings" />,
    );

    await user.hover(screen.getByRole("button", { name: "Workspace settings" }));
    expect(await screen.findAllByText("Workspace settings")).not.toHaveLength(0);
  });

  it("does not render a tooltip when tooltip is omitted", () => {
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);
    expect(screen.getByRole("button", { name: "Workspace settings" })).not.toHaveAttribute("data-slot", "tooltip-trigger");
  });

  it("offers Rename, opening a rename dialog that saves the new name", async () => {
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    fireEvent.click(screen.getByRole("button", { name: "Workspace settings" }));
    fireEvent.click(await screen.findByText("Rename"));

    const input = await screen.findByRole("textbox", { name: "Workspace name" });
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockRename).toHaveBeenCalledWith("ws-1", "Renamed"));
  });

  it("offers Delete, deleting the workspace once confirmed", async () => {
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    fireEvent.click(screen.getByRole("button", { name: "Workspace settings" }));
    fireEvent.click(await screen.findByText("Delete"));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockDeleteWorkspace).toHaveBeenCalledWith(expect.objectContaining({ id: "ws-1" })));
  });
});
