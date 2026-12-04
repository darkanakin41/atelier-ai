import { describe, it, expect, vi, beforeEach } from "vitest";
import { Plus } from "lucide-react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import userEvent from "@testing-library/user-event";

const { mockUpdateAgent, mockTogglePin, mockToggleMute, mockUpdateConfig, mockUpdateLaunchDefaults, mockSetGroupOverride, mockRevealPanel, mockRequestEnvEdit, mockLayouts } = vi.hoisted(() => ({
  mockUpdateAgent: vi.fn(),
  mockTogglePin: vi.fn(),
  mockToggleMute: vi.fn(),
  mockUpdateConfig: vi.fn(),
  mockUpdateLaunchDefaults: vi.fn(),
  mockSetGroupOverride: vi.fn(),
  mockRevealPanel: vi.fn(),
  mockRequestEnvEdit: vi.fn(),
  mockLayouts: { value: {} as Record<string, { root: unknown }> },
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: {
      updateAgent: typeof mockUpdateAgent;
      togglePin: typeof mockTogglePin;
      toggleMute: typeof mockToggleMute;
      updateConfig: typeof mockUpdateConfig;
      updateLaunchDefaults: typeof mockUpdateLaunchDefaults;
      setGroupOverride: typeof mockSetGroupOverride;
      revealPanel: typeof mockRevealPanel;
      requestEnvEdit: typeof mockRequestEnvEdit;
      workspaces: Workspace[];
      layouts: Record<string, { root: unknown }>;
    }) => unknown,
  ) =>
    sel({
      updateAgent: mockUpdateAgent,
      togglePin: mockTogglePin,
      toggleMute: mockToggleMute,
      updateConfig: mockUpdateConfig,
      updateLaunchDefaults: mockUpdateLaunchDefaults,
      setGroupOverride: mockSetGroupOverride,
      revealPanel: mockRevealPanel,
      requestEnvEdit: mockRequestEnvEdit,
      workspaces: [],
      layouts: mockLayouts.value,
    }),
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

import { WorkspaceContextMenu, workspaceDeleteDescription, type WorkspaceMenuAction } from "./WorkspaceContextMenu";
import { makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";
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

function renderMenu(
  onDelete?: () => void,
  onRename?: () => void,
  workspaceOverrides: Partial<Workspace> = {},
  onOpen?: () => void,
  extraActions?: WorkspaceMenuAction[],
) {
  const workspace = makeWorkspace(workspaceOverrides);
  render(
    <ContextMenu>
      <ContextMenuTrigger data-testid="trigger">right-click me</ContextMenuTrigger>
      <WorkspaceContextMenu
        workspace={workspace}
        onDelete={onDelete ? (e) => { e.preventDefault(); onDelete(); } : undefined}
        onRename={onRename ? (e) => { e.preventDefault(); onRename(); } : undefined}
        onOpen={onOpen}
        extraActions={extraActions}
      />
    </ContextMenu>,
  );
  fireEvent.contextMenu(screen.getByTestId("trigger"));
}

function makeSession(sessionId: string): Session {
  return { sessionId, kind: "terminal", status: "idle" };
}

function layoutWithSessions(count: number): { root: unknown } {
  const leaves = Array.from({ length: count }, (_, i) => makeLeaf(makeSession(`s-${i}`)));
  if (leaves.length <= 1) return { root: leaves[0] ?? null };
  return {
    root: { id: "split-1", type: "split", direction: "horizontal", sizes: leaves.map(() => 1), children: leaves },
  };
}

beforeEach(() => {
  mockLayouts.value = {};
  mockUpdateAgent.mockClear();
  mockTogglePin.mockClear();
  mockToggleMute.mockClear();
  mockUpdateConfig.mockClear();
  mockUpdateLaunchDefaults.mockClear();
  mockRevealPanel.mockClear();
  mockRequestEnvEdit.mockClear();
  useAgentAvailability.setState({ availability: {}, checked: false });
});

describe("WorkspaceContextMenu", () => {
  it("lists extra actions first and runs one on click (#528)", async () => {
    const onSelect = vi.fn();
    renderMenu(undefined, undefined, {}, undefined, [{ label: "New terminal", icon: Plus, onSelect }]);
    const items = await screen.findAllByRole("menuitem");
    expect(items[0]).toHaveTextContent("New terminal");
    fireEvent.click(items[0]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("shows no extra actions by default", async () => {
    renderMenu();
    expect(await screen.findByText("Pin")).toBeInTheDocument();
    expect(screen.queryByText("New terminal")).not.toBeInTheDocument();
  });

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

  describe("delete confirmation names the consequence", () => {
    it("counts the workspace's live sessions", async () => {
      mockLayouts.value = { "ws-1": layoutWithSessions(2) };
      renderMenu(vi.fn());
      fireEvent.click(await screen.findByText("Delete"));
      expect(await screen.findByText("This will close 2 sessions and cannot be undone.")).toBeInTheDocument();
    });

    it("uses singular wording for one session", async () => {
      mockLayouts.value = { "ws-1": layoutWithSessions(1) };
      renderMenu(vi.fn());
      fireEvent.click(await screen.findByText("Delete"));
      expect(await screen.findByText("This will close 1 session and cannot be undone.")).toBeInTheDocument();
    });

    it("says the workspace has no live sessions when there are none", async () => {
      renderMenu(vi.fn());
      fireEvent.click(await screen.findByText("Delete"));
      expect(await screen.findByText("This workspace has no live sessions. The workspace will be removed.")).toBeInTheDocument();
    });

    it("workspaceDeleteDescription matches the dialog copy", () => {
      expect(workspaceDeleteDescription(3)).toBe("This will close 3 sessions and cannot be undone.");
      expect(workspaceDeleteDescription(1)).toBe("This will close 1 session and cannot be undone.");
      expect(workspaceDeleteDescription(0)).toBe("This workspace has no live sessions. The workspace will be removed.");
    });
  });

  it("lists every AGENTS entry as a selectable option, including opencode", async () => {
    renderMenu();
    // Open the Agent submenu to reveal agent options
    fireEvent.click(await screen.findByText("Agent"));
    expect(await screen.findByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText("OpenCode")).toBeInTheDocument();
  });

  it("grays out an agent whose binary isn't installed", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    renderMenu();
    fireEvent.click(await screen.findByText("Agent"));
    const opencodeItem = await screen.findByText("OpenCode (not installed)");
    expect(opencodeItem.closest("[role='menuitem']")).toHaveAttribute("aria-disabled", "true");
    const claudeItem = screen.getByText("Claude Code");
    expect(claudeItem.closest("[role='menuitem']")).not.toHaveAttribute("aria-disabled", "true");
  });

  it("clicking a grayed-out agent does not call updateAgent", async () => {
    useAgentAvailability.setState({ availability: { claude: true, opencode: false }, checked: true });
    renderMenu();
    fireEvent.click(await screen.findByText("Agent"));
    const opencodeItem = await screen.findByText("OpenCode (not installed)");
    fireEvent.click(opencodeItem);
    expect(mockUpdateAgent).not.toHaveBeenCalled();
  });

  it("shows a Pin item for an unpinned workspace and calls togglePin on click", async () => {
    renderMenu(undefined, undefined, { pinned: false });
    fireEvent.click(await screen.findByText("Pin"));
    expect(mockTogglePin).toHaveBeenCalledWith("ws-1");
  });

  it("shows an Unpin item for a pinned workspace and calls togglePin on click", async () => {
    renderMenu(undefined, undefined, { pinned: true });
    expect(screen.queryByText("Pin")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText("Unpin"));
    expect(mockTogglePin).toHaveBeenCalledWith("ws-1");
  });

  it("shows a Mute notifications item for an unmuted workspace and calls toggleMute on click", async () => {
    renderMenu(undefined, undefined, { muted: false });
    fireEvent.click(await screen.findByText("Mute notifications"));
    expect(mockToggleMute).toHaveBeenCalledWith("ws-1");
  });

  it("shows an Unmute notifications item for a muted workspace and calls toggleMute on click", async () => {
    renderMenu(undefined, undefined, { muted: true });
    expect(screen.queryByText("Mute notifications")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText("Unmute notifications"));
    expect(mockToggleMute).toHaveBeenCalledWith("ws-1");
  });

  it("clicking Environment… opens the workspace, reveals the panel, and requests env edit mode on the config panel", async () => {
    const onOpen = vi.fn();
    renderMenu(undefined, undefined, {}, onOpen);
    fireEvent.click(await screen.findByText("Environment…"));
    expect(onOpen).toHaveBeenCalledOnce();
    expect(mockRevealPanel).toHaveBeenCalledWith("ws-1");
    expect(mockRequestEnvEdit).toHaveBeenCalledWith("ws-1");
  });

  it("shows an Environment… item for a remote workspace too (#416)", async () => {
    renderMenu(undefined, undefined, { remoteHost: "myserver" });
    expect(await screen.findByText("Environment…")).toBeInTheDocument();
  });

  it("clicking Launch defaults… opens the launch defaults dialog", async () => {
    renderMenu();
    fireEvent.click(await screen.findByText("Launch defaults…"));
    expect(await screen.findByText("Launch defaults")).toBeInTheDocument();
  });

  it('shows a "Move to project…" item and clicking it opens the project dialog', async () => {
    renderMenu();
    fireEvent.click(await screen.findByText("Move to project…"));
    expect(await screen.findByText("Move to project")).toBeInTheDocument();
  });

  describe("Export…", () => {
    it("exports without prompting when the workspace has no env configured", async () => {
      const { save } = await import("@tauri-apps/plugin-dialog");
      vi.mocked(save).mockResolvedValue("/tmp/export.atelier.json");
      renderMenu();
      fireEvent.click(await screen.findByText("Export…"));
      await waitFor(() => expect(save).toHaveBeenCalledOnce());
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("prompts before exporting a workspace with env configured, not exporting until answered (#406)", async () => {
      const { save } = await import("@tauri-apps/plugin-dialog");
      vi.mocked(save).mockClear();
      renderMenu(undefined, undefined, { env: { SECRET_KEY: "sk-abc123" } });
      fireEvent.click(await screen.findByText("Export…"));
      expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
      expect(save).not.toHaveBeenCalled();
    });

    it("excludes env from the export when the user declines the prompt (#406)", async () => {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(save).mockClear().mockResolvedValue("/tmp/export.atelier.json");
      vi.mocked(invoke).mockClear();
      renderMenu(undefined, undefined, { env: { SECRET_KEY: "sk-abc123" } });
      fireEvent.click(await screen.findByText("Export…"));
      fireEvent.click(await screen.findByRole("button", { name: "Exclude" }));
      await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
      const content = (vi.mocked(invoke).mock.calls[0][1] as { content: string }).content;
      expect(content).not.toContain("sk-abc123");
    });

    it("includes env in the export when the user confirms the prompt", async () => {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { invoke } = await import("@tauri-apps/api/core");
      vi.mocked(save).mockClear().mockResolvedValue("/tmp/export.atelier.json");
      vi.mocked(invoke).mockClear();
      renderMenu(undefined, undefined, { env: { FOO: "bar" } });
      fireEvent.click(await screen.findByText("Export…"));
      fireEvent.click(await screen.findByRole("button", { name: "Include" }));
      await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
      const content = (vi.mocked(invoke).mock.calls[0][1] as { content: string }).content;
      expect(JSON.parse(content).env).toEqual({ FOO: "bar" });
    });
  });
});

describe("WorkspaceContextMenu as a dropdown", () => {
  async function openDropdown(onDelete?: () => void, onRename?: () => void) {
    const user = userEvent.setup();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>open</DropdownMenuTrigger>
        <WorkspaceContextMenu
          kind="dropdown"
          workspace={makeWorkspace()}
          onDelete={onDelete ? () => onDelete() : undefined}
          onRename={onRename ? () => onRename() : undefined}
        />
      </DropdownMenu>,
    );
    await user.click(screen.getByRole("button", { name: "open" }));
    return user;
  }

  it("renders the same items as the context menu, as menuitems", async () => {
    await openDropdown(vi.fn());
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Pin",
      "Mute notifications",
      "Agent",
      "Environment…",
      "Launch defaults…",
      "Move to project…",
      "Export…",
      "Delete",
    ]);
  });

  it("styles Delete with the destructive variant", async () => {
    await openDropdown(vi.fn());
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveAttribute("data-variant", "destructive");
  });

  it("calls onRename when Rename is chosen", async () => {
    const onRename = vi.fn();
    const user = await openDropdown(undefined, onRename);
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(onRename).toHaveBeenCalledOnce();
  });

  it("calls togglePin when Pin is chosen", async () => {
    const user = await openDropdown();
    await user.click(screen.getByRole("menuitem", { name: "Pin" }));
    expect(mockTogglePin).toHaveBeenCalledWith("ws-1");
  });

  it("closes the menu before confirming Delete, then calls onDelete on confirm", async () => {
    const onDelete = vi.fn();
    const user = await openDropdown(onDelete);
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("selects an agent from the Agent submenu", async () => {
    const user = await openDropdown();
    screen.getByRole("menuitem", { name: "Agent" }).focus();
    await user.keyboard("{ArrowRight}");
    await user.click(await screen.findByRole("menuitem", { name: "OpenCode" }));
    expect(mockUpdateAgent).toHaveBeenCalledWith("ws-1", "opencode");
  });
});
