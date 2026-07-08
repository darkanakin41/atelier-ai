import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";

const { mockUpdateAgent } = vi.hoisted(() => ({ mockUpdateAgent: vi.fn() }));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { updateAgent: typeof mockUpdateAgent }) => unknown) =>
    sel({ updateAgent: mockUpdateAgent }),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { WorkspaceContextMenu } from "./WorkspaceContextMenu";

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

function renderMenu(onDelete?: () => void, onRename?: () => void) {
  const workspace = makeWorkspace();
  render(
    <ContextMenu>
      <ContextMenuTrigger data-testid="trigger">right-click me</ContextMenuTrigger>
      <WorkspaceContextMenu
        workspace={workspace}
        onDelete={onDelete ? (e) => { e.preventDefault(); onDelete(); } : undefined}
        onRename={onRename ? (e) => { e.preventDefault(); onRename(); } : undefined}
      />
    </ContextMenu>,
  );
  fireEvent.contextMenu(screen.getByTestId("trigger"));
}

beforeEach(() => {
  mockUpdateAgent.mockClear();
});

describe("WorkspaceContextMenu", () => {
  it("shows Delete item when onDelete is provided", async () => {
    renderMenu(vi.fn());
    expect(await screen.findByText("Delete")).toBeInTheDocument();
  });

  it("does not show Delete item when onDelete is not provided", async () => {
    renderMenu(undefined);
    await waitFor(() => {
      expect(screen.queryByText("Delete")).not.toBeInTheDocument();
    });
  });

  it("clicking Delete opens a confirmation dialog instead of calling onDelete immediately", async () => {
    const onDelete = vi.fn();
    renderMenu(onDelete);

    fireEvent.click(await screen.findByText("Delete"));
    expect(onDelete).not.toHaveBeenCalled();
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
  });

  it("confirming the dialog calls onDelete", async () => {
    const onDelete = vi.fn();
    renderMenu(onDelete);

    fireEvent.click(await screen.findByText("Delete"));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await Promise.resolve();
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("cancelling the dialog does not call onDelete", async () => {
    const onDelete = vi.fn();
    renderMenu(onDelete);

    fireEvent.click(await screen.findByText("Delete"));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("lists every AGENTS entry as a selectable option, including opencode", async () => {
    renderMenu();
    // Open the Agent submenu to reveal agent options
    fireEvent.click(await screen.findByText("Agent"));
    expect(await screen.findByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText("OpenCode")).toBeInTheDocument();
  });
});
