import { useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectLeaves, makeLeaf } from "@/lib/paneTree";
import type { Session } from "@/lib/workspaceTypes";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

import { useWorkspaces, type Workspace } from "@/store/workspaces";
import { CommandPalette } from "./CommandPalette";

const noop = () => {};
const PROPS = {
  onSelectWorkspace: noop, onOpenDashboard: noop, onOpenAttentionQueue: noop, onOpenMachines: noop, onOpenCompare: noop, onFinishWorktree: noop,
  onOpenUsage: noop, onOpenSettings: noop, onShowShortcuts: noop, onNewWorkspace: noop, onNewTerminalSession: noop,
  onNewAgentSession: noop, onSplitHorizontal: noop, onSplitVertical: noop, onSplitHorizontalTerminal: noop,
  onSplitVerticalTerminal: noop, onCloseFocusedPane: noop, onReorganizeLayout: noop, onGoToNextBlocked: noop,
  sessionActionsEnabled: false, hasFocusedSession: false, canReorganizeLayout: false, blockedSessionCount: 0,
};

const workspace = (id: string): Workspace => ({
  id, type: "workbench", name: id, folder: `/${id}`, agentId: "claude", projectId: "p1", createdAt: 0, sessionCount: 1,
});
const layout = (session: Partial<Session> & { sessionId: string }) => ({
  root: makeLeaf({ kind: "agent", status: "working", ...session }),
  activeSessionId: session.sessionId,
});
const search = (value: string) => fireEvent.change(screen.getByRole("combobox"), { target: { value } });

// Like the app: only the active workspace has its panes mounted.
function Shell() {
  const [open, setOpen] = useState(true);
  const activeId = useWorkspaces((s) => s.activeId);
  const root = useWorkspaces((s) => (activeId ? s.layouts[activeId]?.root : null));
  return (
    <>
      {collectLeaves(root ?? null).map(({ session }) => (
        <div key={session.sessionId} tabIndex={-1} data-testid={session.sessionId} data-pane-focus-wrapper={session.sessionId} />
      ))}
      <CommandPalette {...PROPS} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

describe("CommandPalette on the real workspaces store", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    useWorkspaces.setState({
      workspaces: [workspace("front"), workspace("back")],
      layouts: { front: layout({ sessionId: "s1", name: "Write docs" }), back: layout({ sessionId: "s2", name: "Fix checkout" }) },
      activeId: "front",
    });
  });

  it("follows the status and the title of a session while it is open", () => {
    render(<Shell />);
    search("checkout");
    const dot = () => within(screen.getByRole("option")).getByRole("img");
    expect(dot()).toHaveAttribute("data-status", "working");

    act(() => useWorkspaces.getState().applySessionEvent("back", "s2", "blocked"));
    expect(dot()).toHaveAttribute("data-status", "blocked");

    act(() => useWorkspaces.getState().renameSession("back", "s2", "Rework checkout"));
    expect(screen.getByRole("option")).toHaveTextContent("Rework checkout");
  });

  it("finds an unnamed terminal by its label and by its kind", () => {
    useWorkspaces.setState({
      layouts: { front: layout({ sessionId: "s1", name: "Write docs" }), back: layout({ sessionId: "s2", kind: "terminal" }) },
    });
    render(<Shell />);
    for (const query of ["shell", "terminal"]) {
      search(query);
      expect(screen.getAllByRole("option")[0]).toHaveTextContent("SHELL");
    }
  });

  it("focuses a pane that only the jump mounts", async () => {
    render(<Shell />);
    expect(screen.queryByTestId("s2")).not.toBeInTheDocument();
    search("checkout");
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    await waitFor(() => expect(screen.getByTestId("s2")).toHaveFocus());
  });
});

it("offers to finish the worktree of the active workspace", () => {
  const onFinishWorktree = vi.fn();
  const { rerender } = render(<CommandPalette open onClose={noop} {...PROPS} onFinishWorktree={onFinishWorktree} />);
  expect(screen.queryByText("Finish this worktree")).not.toBeInTheDocument();
  rerender(<CommandPalette open onClose={noop} {...PROPS} onFinishWorktree={onFinishWorktree} activeWorkspace={workspace("w1")} />);
  fireEvent.click(screen.getByText("Finish this worktree"));
  expect(onFinishWorktree).toHaveBeenCalledTimes(1);
});
