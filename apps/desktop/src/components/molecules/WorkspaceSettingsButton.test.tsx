import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  it("opens the workspace menu as a dropdown on click", async () => {
    const user = userEvent.setup();
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    await user.click(screen.getByRole("button", { name: "Workspace settings" }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Environment…" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Launch defaults…" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Move to project…" })).toBeInTheDocument();
  });

  it("marks the trigger as a menu popup", () => {
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);
    expect(screen.getByRole("button", { name: "Workspace settings" })).toHaveAttribute("aria-haspopup", "menu");
  });

  it("opens from the keyboard and returns focus to the trigger on Escape", async () => {
    const user = userEvent.setup();
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);
    const trigger = screen.getByRole("button", { name: "Workspace settings" });

    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getAllByRole("menuitem")[0]).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("fires the item's action when selected", async () => {
    const user = userEvent.setup();
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    await user.click(screen.getByRole("button", { name: "Workspace settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Mute notifications" }));

    expect(mockToggleMute).toHaveBeenCalledWith("ws-1");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("forwards onOpen to the underlying menu", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(
      <WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" onOpen={onOpen} />,
    );

    await user.click(screen.getByRole("button", { name: "Workspace settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Environment…" }));

    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("shows a tooltip with the given text when tooltip is provided", async () => {
    const user = userEvent.setup();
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
    const user = userEvent.setup();
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    await user.click(screen.getByRole("button", { name: "Workspace settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));

    const input = await screen.findByRole("textbox", { name: "Workspace name" });
    await user.clear(input);
    await user.type(input, "Renamed");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(mockRename).toHaveBeenCalledWith("ws-1", "Renamed"));
  });

  it("offers Delete, deleting the workspace once confirmed", async () => {
    const user = userEvent.setup();
    render(<WorkspaceSettingsButton workspace={makeWorkspace()} icon={Settings2} label="Workspace settings" />);

    await user.click(screen.getByRole("button", { name: "Workspace settings" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockDeleteWorkspace).toHaveBeenCalledWith(expect.objectContaining({ id: "ws-1" })));
  });
});
