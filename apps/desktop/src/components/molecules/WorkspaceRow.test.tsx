import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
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
  WorkspaceContextMenu: () => null,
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

  it("sessionCount > 1 shows the session count badge", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} sessionCount={3} />);
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("sessionCount === 1 does not show the session count badge", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} sessionCount={1} />);
    expect(screen.queryByText("1")).not.toBeInTheDocument();
  });

  it("shows the Server icon when remoteHost is set", () => {
    const ws = makeWorkspace({ remoteHost: "myserver.example.com" });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(screen.getByTitle("myserver.example.com")).toBeInTheDocument();
  });

  it("does not show the Server icon when remoteHost is null", () => {
    const ws = makeWorkspace({ remoteHost: undefined });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(screen.queryByTitle(/./)).not.toBeInTheDocument();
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

  it("subtitle contains 'run' text when workspace.sessionCount > 0", () => {
    const ws = makeWorkspace({ sessionCount: 3, lastOpenedAt: undefined });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = screen.getByText(/Claude Code/);
    expect(subtitle.textContent).toContain("run");
  });

  it("shows the blocked badge when status=blocked", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="blocked" />);
    expect(screen.getByText("!")).toBeInTheDocument();
  });

  it("does not show the blocked badge when status is not blocked", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} status="idle" />);
    expect(screen.queryByText("!")).not.toBeInTheDocument();
  });

  it("ArrowDown on the first button focuses the second button", () => {
    const ws1 = makeWorkspace({ id: "ws-1", name: "Alpha" });
    const ws2 = makeWorkspace({ id: "ws-2", name: "Beta" });
    const { container } = render(
      <ul>
        <WorkspaceRow workspace={ws1} active={false} sessionCount={0} status="idle" onOpen={vi.fn()} />
        <WorkspaceRow workspace={ws2} active={false} sessionCount={0} status="idle" onOpen={vi.fn()} />
      </ul>
    );
    const buttons = container.querySelectorAll("[data-ws-btn]");
    (buttons[0] as HTMLElement).focus();
    fireEvent.keyDown(buttons[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[1]);
  });

  it("board workspace renders a Kanban icon", () => {
    const ws = makeWorkspace({ type: "board" });
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(container.querySelector(".lucide-kanban")).toBeInTheDocument();
  });

  it("workbench workspace does not render a Kanban icon", () => {
    const ws = makeWorkspace({ type: "workbench" });
    const { container } = render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(container.querySelector(".lucide-kanban")).not.toBeInTheDocument();
  });

  it("board workspace subtitle shows 'Board' instead of the agent label", () => {
    const ws = makeWorkspace({ type: "board", lastOpenedAt: undefined });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    expect(screen.getByText("Board")).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(AGENTS["claude"].label))).not.toBeInTheDocument();
  });

  it("board workspace subtitle shows 'Board · <relative time>' when lastOpenedAt is set", () => {
    const ws = makeWorkspace({ type: "board", lastOpenedAt: Date.now() - 60000 * 5 });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = screen.getByText(/Board/);
    expect(subtitle.textContent).toContain("Board");
    expect(subtitle.textContent).toContain("·");
  });

  it("board workspace subtitle shows plain 'Board' when lastOpenedAt is not set", () => {
    const ws = makeWorkspace({ type: "board", lastOpenedAt: undefined, sessionCount: 0 });
    render(<WorkspaceRow {...DEFAULT_PROPS} workspace={ws} />);
    const subtitle = screen.getByText("Board");
    expect(subtitle.textContent).toBe("Board");
  });
});

describe("WorkspaceRow flag indicator", () => {
  it("shows a bookmark icon when hasFlagged is true", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} hasFlagged={true} />);
    expect(screen.getByTitle("Flagged for follow-up")).toBeInTheDocument();
  });

  it("does not show a bookmark icon when hasFlagged is false", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} hasFlagged={false} />);
    expect(screen.queryByTitle("Flagged for follow-up")).not.toBeInTheDocument();
  });

  it("does not show a bookmark icon when hasFlagged is omitted", () => {
    render(<WorkspaceRow {...DEFAULT_PROPS} />);
    expect(screen.queryByTitle("Flagged for follow-up")).not.toBeInTheDocument();
  });
});
