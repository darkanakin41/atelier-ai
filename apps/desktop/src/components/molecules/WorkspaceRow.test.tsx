import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import type { Workspace } from "@/store/workspaces";

const { mockRename, mockRemove } = vi.hoisted(() => ({
  mockRename: vi.fn(),
  mockRemove: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { rename: typeof mockRename; remove: typeof mockRemove }) => unknown) =>
    sel({ rename: mockRename, remove: mockRemove }),
}));

vi.mock("@/components/molecules/WorkspaceContextMenu", () => ({
  WorkspaceContextMenu: (props: {
    onRename?: (e: { stopPropagation: () => void }) => void;
    onDelete?: (e: { stopPropagation: () => void }) => void;
  }) => (
    <>
      <div data-testid="trigger-rename" onClick={() => props.onRename?.({ stopPropagation: () => {} })} />
      <div data-testid="trigger-delete" onClick={() => props.onDelete?.({ stopPropagation: () => {} })} />
    </>
  ),
}));

const { mockAnnounce } = vi.hoisted(() => ({ mockAnnounce: vi.fn() }));
vi.mock("@/store/announcer", () => ({
  useAnnouncer: { getState: () => ({ announce: mockAnnounce }) },
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { WorkspaceRow } from "./WorkspaceRow";
import { AGENTS } from "@/lib/agents";

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "ws-1",
    type: "workbench",
    name: "My Project",
    folder: "/home/user/project",
    agentId: "claude",
    projectId: "p1",
    createdAt: Date.now(),
    sessionCount: 2,
    remoteHost: undefined,
    lastOpenedAt: undefined,
    env: {},
    ...overrides,
  };
}

const DEFAULT_PROPS = {
  workspace: makeWorkspace(),
  active: false,
  sessionCount: 0,
  status: "idle" as const,
  onOpen: vi.fn(),
};

beforeEach(() => {
  mockRename.mockClear();
  mockRemove.mockClear();
  mockAnnounce.mockClear();
  DEFAULT_PROPS.onOpen.mockClear();
});

describe("WorkspaceRow", () => {
  it("renders the workspace name", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ name: "My Project" })} />);
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("renders the agent label", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ agentId: "claude" })} />);
    expect(screen.getByText(new RegExp(AGENTS["claude"].label))).toBeInTheDocument();
  });

  it("clicking the workspace button calls onOpen", () => {
    const onOpen = vi.fn();
    render(<WorkspaceRow {...DEFAULT_PROPS} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("removes the workspace and announces the deletion to the screen-reader live region", async () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ id: "ws-1", name: "My Project" })} />);
    fireEvent.click(screen.getByTestId("trigger-delete"));
    await Promise.resolve();

    expect(mockRemove).toHaveBeenCalledWith("ws-1");
    expect(mockAnnounce).toHaveBeenCalledWith("Workspace My Project deleted");
  });

  it("sessionCount > 1 shows the session count badge", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} sessionCount={3} />);
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("sessionCount === 1 does not show the session count badge", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} sessionCount={1} />);
    expect(screen.queryByText("1")).not.toBeInTheDocument();
  });

  it("shows the Server icon when remoteHost is set", async () => {
    const ws = makeWorkspace({ remoteHost: "myserver.example.com" });
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const trigger = container.querySelector(".lucide-server")!.closest('[data-slot="tooltip-trigger"]') as HTMLElement;
    expect(trigger).toBeInTheDocument();
    fireEvent.focus(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("myserver.example.com");
  });

  it("does not show the Server icon when remoteHost is null", () => {
    const ws = makeWorkspace({ remoteHost: undefined });
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(container.querySelector(".lucide-server")).toBeNull();
  });

  it("renders without error when sessionCount is 0 (running=false)", () => {
    const ws = makeWorkspace();
    expect(() =>
      render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} sessionCount={0} />)
    ).not.toThrow();
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("subtitle contains '·' when lastOpenedAt is set", () => {
    const ws = makeWorkspace({ lastOpenedAt: Date.now() - 60000 * 5 });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = screen.getByText(/Claude Code/);
    expect(subtitle.textContent).toContain("·");
  });

  it("subtitle does not contain '·' when lastOpenedAt is undefined and sessionCount is 0", () => {
    const ws = makeWorkspace({ lastOpenedAt: undefined, sessionCount: 0 });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = screen.getByText(/Claude Code/);
    expect(subtitle.textContent).not.toContain("·");
  });

  it("subtitle contains 'session' text when workspace.sessionCount > 0", () => {
    const ws = makeWorkspace({ sessionCount: 3, lastOpenedAt: undefined });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = screen.getByText(/Claude Code/);
    expect(subtitle.textContent).toContain("session");
  });

  it("shows the numeric blocked badge when blockedCount > 0", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="blocked" blockedCount={2} />);
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("shows the pluralized blocked-count sentence as tooltip content on hover", async () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="blocked" blockedCount={2} />);
    await userEvent.hover(screen.getByText("2"));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("2 need you");
  });

  it("singularizes the blocked-count sentence when blockedCount is 1", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="blocked" blockedCount={1} />);
    expect(screen.getByRole("img", { name: "1 needs you" })).toBeInTheDocument();
  });

  it("names the row's indicators inside the button instead of making them separate tab stops", () => {
    const { container } = render(
      <WorkspaceRow
        {...DEFAULT_PROPS}
        workspace={makeWorkspace({ remoteHost: "myserver", muted: true })}
        status="blocked"
        blockedCount={2}
        hasFlagged
      />,
    );
    const button = screen.getByRole("button");
    expect(button.querySelector("[tabindex]")).toBeNull();
    expect(container.querySelectorAll("button")).toHaveLength(1);
    expect(screen.getByRole("img", { name: "2 need you" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Notifications muted" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Flagged for follow-up" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "myserver" })).toBeInTheDocument();
    expect(button).toHaveAccessibleName(/myserver/);
  });

  it("marks the active row with aria-current", () => {
    const { rerender } = render(<WorkspaceRow {...DEFAULT_PROPS} active />);
    expect(screen.getByRole("button")).toHaveAttribute("aria-current", "page");
    rerender(<WorkspaceRow {...DEFAULT_PROPS} active={false} />);
    expect(screen.getByRole("button")).not.toHaveAttribute("aria-current");
  });

  it("does not show the blocked badge when blockedCount is 0", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} status="idle" blockedCount={0} />);
    expect(container.querySelector('[data-badge="blocked"]')).toBeNull();
  });

  it("does not show the blocked badge when blockedCount is omitted (defaults to 0)", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} status="idle" />);
    expect(container.querySelector('[data-badge="blocked"]')).toBeNull();
  });

  it("shows × badge when hasExited is true, with a text alternative", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} hasExited={true} />);
    expect(container.textContent).toContain("×");
    expect(screen.getByRole("img", { name: "All sessions exited" })).toBeInTheDocument();
  });

  it("shows the blocked badge instead of × when both hasExited and blockedCount > 0", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} hasExited={true} status="blocked" blockedCount={2} />);
    expect(container.querySelector('[data-badge="blocked"]')).toBeInTheDocument();
    expect(screen.queryByText("×")).not.toBeInTheDocument();
  });

  it("shows × badge instead of the 'Session done' dot when both hasExited and status=done", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} hasExited={true} status="done" />);
    expect(screen.getByText("×")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Session done" })).not.toBeInTheDocument();
  });

  it("shows sky dot when status=done and no exited or blocked", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} status="done" />);
    const dot = container.querySelector('[data-status="done"]');
    expect(dot).toBeInTheDocument();
  });

  it("shows sky dot when hasUnread=true and no exited or blocked", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} hasUnread={true} />);
    const dot = container.querySelector('[data-status="done"]');
    expect(dot).toBeInTheDocument();
  });

  it("shows no status badge when status=idle and no exited/unread/blocked", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} status="idle" />);
    expect(container.querySelector('[data-badge="blocked"]')).toBeNull();
    expect(screen.queryByText("×")).not.toBeInTheDocument();
    expect(container.querySelector('[data-status="done"]')).not.toBeInTheDocument();
  });

  it("renders no sky dot when status is idle and hasUnread is false", () => {
    const { container } = render(
      <WorkspaceRow
        {...DEFAULT_PROPS}
        status="idle"
        hasUnread={false}
      />
    );
    expect(container.querySelector('[data-status="done"]')).toBeNull();
  });

  it("labels the sky dot 'Session done' when status is done", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="done" />);
    expect(screen.getByRole("img", { name: "Session done" })).toBeInTheDocument();
  });

  it("labels the sky dot 'Unread messages' when only hasUnread is true", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="idle" hasUnread={true} />);
    expect(screen.getByRole("img", { name: "Unread messages" })).toBeInTheDocument();
  });

  it("exposes the workspace name via data-workspace-name for the sidebar's type-ahead", () => {
    const ws = makeWorkspace({ name: "Alpha" });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(screen.getByText("Alpha").closest("[data-ws-btn]")).toHaveAttribute("data-workspace-name", "Alpha");
  });

  it("subtitle text has text-xs class", () => {
    const ws = makeWorkspace();
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = container.querySelector(".font-mono.truncate");
    expect(subtitle).toHaveClass("text-xs");
  });

  it("subtitle text does NOT have text-micro class", () => {
    const ws = makeWorkspace();
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = container.querySelector(".font-mono.truncate");
    expect(subtitle).not.toHaveClass("text-micro");
  });
});

describe("WorkspaceRow flag indicator", () => {
  it("shows a bookmark icon when hasFlagged is true", async () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} hasFlagged={true} />);
    const trigger = container.querySelector(".lucide-bookmark")!.closest('[data-slot="tooltip-trigger"]') as HTMLElement;
    expect(trigger).toBeInTheDocument();
    fireEvent.focus(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Flagged for follow-up");
  });

  it("does not show a bookmark icon when hasFlagged is false", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} hasFlagged={false} />);
    expect(container.querySelector(".lucide-bookmark")).toBeNull();
  });

  it("does not show a bookmark icon when hasFlagged is omitted", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} />);
    expect(container.querySelector(".lucide-bookmark")).toBeNull();
  });

  it("shows a muted icon when the workspace is muted", async () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ muted: true })} />);
    const trigger = container.querySelector(".lucide-bell-off")!.closest('[data-slot="tooltip-trigger"]') as HTMLElement;
    expect(trigger).toBeInTheDocument();
    fireEvent.focus(trigger);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Notifications muted");
  });

  it("does not show a muted icon when the workspace is not muted", () => {
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ muted: false })} />);
    expect(container.querySelector(".lucide-bell-off")).toBeNull();
  });
});

describe("WorkspaceRow rename mode", () => {
  it("cancels on Escape without closing the page behind the sidebar", () => {
    const onWindowKeyDown = vi.fn();
    window.addEventListener("keydown", onWindowKeyDown);
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace()} />);
    fireEvent.click(screen.getByTestId("trigger-rename"));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Workspace name" }), { key: "Escape" });
    window.removeEventListener("keydown", onWindowKeyDown);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(onWindowKeyDown).not.toHaveBeenCalled();
    expect(mockRename).not.toHaveBeenCalled();
  });

  it("clicking Save renames the workspace and exits edit mode", async () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ name: "My Project" })} />);
    fireEvent.click(screen.getByTestId("trigger-rename"));

    const input = screen.getByLabelText("Workspace name");
    fireEvent.change(input, { target: { value: "New Name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(mockRename).toHaveBeenCalledWith("ws-1", "New Name");
    expect(await screen.findByText("My Project")).toBeInTheDocument();
  });

  it("clicking Cancel discards the draft without renaming", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={makeWorkspace({ name: "My Project" })} />);
    fireEvent.click(screen.getByTestId("trigger-rename"));

    const input = screen.getByLabelText("Workspace name");
    fireEvent.change(input, { target: { value: "Discarded" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mockRename).not.toHaveBeenCalled();
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });
});
