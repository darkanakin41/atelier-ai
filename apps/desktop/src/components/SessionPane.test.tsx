import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { useImperativeHandle } from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { SessionPane } from "./SessionPane";
import { Terminal } from "@/components/Terminal";
import { PreviewPaneBody } from "@/components/organisms/PreviewPaneBody";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { quotePathForShell } from "@/lib/terminalInput";
import type { Session } from "@/store/workspaces";

const mockDndContext = vi.hoisted(() => ({
  active: null as null | { id: string; rect: { current: { translated: { left: number; top: number; width: number; height: number } | null } } },
  over: null as null | { id: string; rect: { left: number; top: number; width: number; height: number } },
}));

vi.mock("@dnd-kit/core", () => ({
  useDraggable: () => ({
    attributes: { "data-dnd-attributes": "" },
    listeners: { "data-dnd-listeners": "" },
    setNodeRef: vi.fn(),
    transform: null,
    isDragging: false,
  }),
  useDroppable: () => ({
    setNodeRef: vi.fn(),
    isOver: false,
  }),
  useDndContext: () => mockDndContext,
}));
vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Translate: { toString: () => "" } },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
const mockInsertText = vi.hoisted(() => vi.fn());
// The mock forwards its ref (React 19 ref-as-prop) to a spyable TerminalHandle so
// drop tests can assert insertText, and PermissionGate can call getVisibleScreen.
vi.mock("@/components/Terminal", () => ({
  Terminal: vi.fn((props: { ref?: React.Ref<unknown> }) => {
    useImperativeHandle(props.ref, () => ({
      exportBuffer: () => "",
      focus: () => {},
      getVisibleScreen: () => "",
      insertText: mockInsertText,
    }));
    return null;
  }),
}));
vi.mock("@/components/organisms/PreviewPaneBody", () => ({
  PreviewPaneBody: vi.fn(() => <div data-testid="preview-pane-body" />),
}));
vi.mock("@/components/organisms/CodeViewer", () => ({ CodeViewer: vi.fn(() => null) }));
const mockWrite = vi.hoisted(() => vi.fn());
vi.mock("@/lib/SessionManager", () => ({ default: { write: mockWrite } }));
// The mocked Terminal's getVisibleScreen() returns "" (above), so PermissionGate's
// getScreen() reads "" in this file — stub the keystroke computation itself so
// clicking Approve/Deny can be exercised without real screen text.
const mockComputeApprovalKeystrokes = vi.hoisted(() => vi.fn((): string | null => "1\r"));
vi.mock("@/lib/permissionKeystrokes", () => ({ computeApprovalKeystrokes: mockComputeApprovalKeystrokes }));
const mockOpenUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl }));

const mockMachineState = vi.hoisted(() => ({ machineId: null as string | null }));
vi.mock("@/store/machine", () => ({
  useMachine: (sel: (s: typeof mockMachineState) => unknown) => sel(mockMachineState),
}));

const mockOpenPreviewPane = vi.hoisted(() => vi.fn());
const mockOpenFile = vi.hoisted(() => vi.fn());
const mockPreviewDetections = vi.hoisted(() => ({ current: {} as Record<string, string> }));
const mockWorkspaces = vi.hoisted(() => ({ current: [] as { id: string; folder: string }[] }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: {
      openPreviewPane: typeof mockOpenPreviewPane;
      previewDetections: Record<string, string>;
      openFile: typeof mockOpenFile;
      workspaces: { id: string; folder: string }[];
    }) => unknown,
  ) =>
    sel({
      openPreviewPane: mockOpenPreviewPane,
      previewDetections: mockPreviewDetections.current,
      openFile: mockOpenFile,
      workspaces: mockWorkspaces.current,
    }),
}));

const mockBackendClient = vi.hoisted(() => ({ takeControl: vi.fn() }));
vi.mock("@/store/backend", () => ({
  useBackend: (sel: (s: { client: typeof mockBackendClient }) => unknown) => sel({ client: mockBackendClient }),
}));

function makeSession(overrides?: Partial<Session>): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

// Reset/Export/Split-down/Flag/Mute/Handoff-note now live inside the header's
// overflow menu — open it before interacting with any of them.
function openOverflow() {
  fireEvent.click(screen.getByTitle("More actions"));
}

// Fire the latest Terminal's onEvent (the pane's handleEvent) — used to drive
// the pane's blocked/tool-detail state machine from tests.
function emitEvent(event: unknown) {
  const calls = vi.mocked(Terminal).mock.calls;
  const onEvent = calls[calls.length - 1]?.[0].onEvent as ((e: unknown) => void) | undefined;
  onEvent?.(event);
}

const baseProps = {
  index: 0,
  isActive: false,
  workspaceId: "ws-1",
  ptyId: "s1:0",
  command: "claude",
  args: [],
  agentId: "claude" as const,
  onFocus: vi.fn(),
  onClose: vi.fn(),
  onExit: vi.fn(),
  onShortcut: vi.fn(() => false as boolean),
  onReset: vi.fn(),
  onToggleFullscreen: vi.fn(),
  onSplit: vi.fn(),
  isFullscreen: false,
  hidden: false,
  visible: true,
};

describe("SessionPane permission gate", () => {
  it("is hidden when status is working", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "working" })} />);
    expect(screen.queryByText(/needs you/i)).not.toBeInTheDocument();
  });

  it("is hidden when status is exited", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "exited" })} />);
    expect(screen.queryByText(/needs you/i)).not.toBeInTheDocument();
  });

  it("is shown when status is blocked, with the generic label absent tool detail", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(screen.getByText("Needs you")).toBeInTheDocument();
  });

  it("shows the tool name and target once a blocked event carries them", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    const calls = vi.mocked(Terminal).mock.calls;
    const onEvent = calls[calls.length - 1]?.[0].onEvent as
      | ((e: { type: "blocked"; toolName?: string; toolTarget?: string }) => void)
      | undefined;
    act(() => onEvent?.({ type: "blocked", toolName: "Write", toolTarget: "/a/b/SessionPane.tsx" }));
    expect(screen.getByText("Needs you — Write")).toBeInTheDocument();
    expect(screen.getByText("SessionPane.tsx")).toBeInTheDocument();
  });

  it("clears the cached tool detail when a subsequent non-blocked event arrives", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    act(() => emitEvent({ type: "blocked", toolName: "Write", toolTarget: "/a/b/SessionPane.tsx" }));
    expect(screen.getByText("Needs you — Write")).toBeInTheDocument();

    act(() => emitEvent("done"));

    // session.status is still "blocked" (a prop the parent owns), so the gate
    // stays mounted — but the stale tool/target must no longer show.
    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(screen.queryByText("Needs you — Write")).not.toBeInTheDocument();
    expect(screen.queryByText("SessionPane.tsx")).not.toBeInTheDocument();
  });

  it("does not leak stale tool detail when a plain-string 'blocked' event follows a detailed one", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    act(() => emitEvent({ type: "blocked", toolName: "Write", toolTarget: "/a/b/SessionPane.tsx" }));
    expect(screen.getByText("Needs you — Write")).toBeInTheDocument();

    act(() => emitEvent("blocked"));

    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(screen.queryByText("Needs you — Write")).not.toBeInTheDocument();
    expect(screen.queryByText("SessionPane.tsx")).not.toBeInTheDocument();
  });

  it("dismisses immediately once Approve/Deny actually sends keystrokes, without waiting for a status change", () => {
    mockWrite.mockClear();
    mockComputeApprovalKeystrokes.mockClear().mockReturnValue("1\r");
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(screen.getByText("Needs you")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    // session.status is still "blocked" (the parent hasn't changed it) — the
    // bar must disappear anyway, from the click alone.
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument();
    expect(mockWrite).toHaveBeenCalledWith("s1:0", "1\r");
  });

  it("does not dismiss when the click couldn't compute keystrokes for the current screen", () => {
    mockWrite.mockClear();
    mockComputeApprovalKeystrokes.mockClear().mockReturnValue(null);
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("re-arms after a dismiss once a fresh 'blocked' event arrives", () => {
    mockWrite.mockClear();
    mockComputeApprovalKeystrokes.mockClear().mockReturnValue("1\r");
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument();

    act(() => emitEvent("blocked"));

    expect(screen.getByText("Needs you")).toBeInTheDocument();
  });
});

describe("SessionPane status ring", () => {
  it("rings the pane in the primary accent when blocked", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(container.querySelector('[data-status-ring="blocked"]')).not.toBeNull();
  });
  it("rings the pane blue when done", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "done" })} />);
    expect(container.querySelector('[data-status-ring="done"]')).not.toBeNull();
  });
  it("no ring when working", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "working" })} />);
    expect(container.querySelector("[data-status-ring]")).toBeNull();
  });
  it("no ring when idle", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "idle" })} />);
    expect(container.querySelector("[data-status-ring]")).toBeNull();
  });
  it("no ring when exited", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "exited" })} />);
    expect(container.querySelector("[data-status-ring]")).toBeNull();
  });
});

describe("SessionPane header controls", () => {
  it("fullscreen toggle calls onToggleFullscreen", () => {
    const onToggleFullscreen = vi.fn();
    render(
      <SessionPane {...baseProps} onToggleFullscreen={onToggleFullscreen} session={makeSession()} />,
    );
    fireEvent.click(screen.getByTitle("Fullscreen"));
    expect(onToggleFullscreen).toHaveBeenCalledOnce();
  });

  it("shows an exit-fullscreen control when fullscreen", () => {
    render(<SessionPane {...baseProps} isFullscreen session={makeSession()} />);
    expect(screen.getByTitle("Exit fullscreen")).toBeInTheDocument();
    expect(screen.queryByTitle("Fullscreen")).not.toBeInTheDocument();
  });

  it("collapses to display:none when hidden but stays mounted", () => {
    const { container } = render(
      <SessionPane {...baseProps} hidden session={makeSession({ name: "KEPT" })} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("hidden")).toBe(true);
    expect(root.classList.contains("flex")).toBe(false);
    // Still rendered (not unmounted) so its terminal/PTY survives.
    expect(screen.getByText("KEPT")).toBeInTheDocument();
  });

  it("overlays the whole workspace area when fullscreen so it escapes the tile tree", () => {
    const { container } = render(
      <SessionPane {...baseProps} isFullscreen session={makeSession()} />,
    );
    const root = container.firstElementChild as HTMLElement;
    // Promoted to an absolute overlay rather than staying a flex child trapped in
    // its tile slot (which kept its wrapper's proportional size in the pane tree).
    expect(root.classList.contains("absolute")).toBe(true);
    expect(root.classList.contains("inset-0")).toBe(true);
    // z-50 is what stacks the overlay above the sibling tiles — assert it explicitly.
    expect(root.classList.contains("z-50")).toBe(true);
    expect(root.classList.contains("relative")).toBe(false);
  });

  it("stays an in-flow relative tile when not fullscreen", () => {
    const { container } = render(
      <SessionPane {...baseProps} session={makeSession()} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.classList.contains("relative")).toBe(true);
    expect(root.classList.contains("absolute")).toBe(false);
    expect(root.classList.contains("inset-0")).toBe(false);
  });

  it("reset asks for confirmation before calling onReset", async () => {
    const onReset = vi.fn();
    render(<SessionPane {...baseProps} onReset={onReset} session={makeSession()} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /reset session/i }));
    expect(onReset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await Promise.resolve();
    expect(onReset).toHaveBeenCalledOnce();
  });

  it("invokes onSplit with direction when split buttons are clicked", () => {
    const onSplit = vi.fn();
    render(<SessionPane {...baseProps} onSplit={onSplit} session={makeSession()} />);
    fireEvent.click(screen.getByTitle("Split right"));
    expect(onSplit).toHaveBeenCalledWith("horizontal");
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /split down/i }));
    expect(onSplit).toHaveBeenCalledWith("vertical");
  });

  it("close button closes immediately without a dialog when idle", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "idle" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("close button closes immediately without a dialog when done", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "done" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("close button closes immediately without a dialog when exited", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "exited" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("close button opens a confirmation dialog when working", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "working" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("close button opens a confirmation dialog when blocked", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "blocked" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("close button calls onClose after confirming when working", async () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "working" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await Promise.resolve();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("reset dialog when cancelled does not call onReset", async () => {
    const onReset = vi.fn();
    render(<SessionPane {...baseProps} onReset={onReset} session={makeSession()} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /reset session/i }));
    // Dialog is open — click Cancel
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await Promise.resolve();
    expect(onReset).not.toHaveBeenCalled();
  });

  it("close button when working and cancelled does not call onClose", async () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "working" })} />);
    fireEvent.click(screen.getByTitle("Close session"));
    // Dialog is open — click Cancel
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await Promise.resolve();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("SessionPane drag grip", () => {
  it("has cursor-grab and drag attributes when not fullscreen", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const grip = container.querySelector("button.cursor-grab") as HTMLElement;
    expect(grip).not.toBeNull();
    expect(grip).toHaveAttribute("data-dnd-attributes");
    expect(grip).toHaveAttribute("data-dnd-listeners");
  });

  it("has cursor-default and no drag attributes when fullscreen", () => {
    const { container } = render(<SessionPane {...baseProps} isFullscreen session={makeSession()} />);
    expect(container.querySelector("button.cursor-grab")).toBeNull();
    const grip = container.querySelector("button.cursor-default") as HTMLElement;
    expect(grip).not.toBeNull();
    expect(grip).not.toHaveAttribute("data-dnd-attributes");
    expect(grip).not.toHaveAttribute("data-dnd-listeners");
  });
});

describe("SessionPane inline rename", () => {
  it("double-clicking the label enters edit mode pre-filled with the current label", () => {
    render(<SessionPane {...baseProps} session={makeSession({ name: "CUSTOM" })} />);
    expect(screen.queryByLabelText("Session name")).not.toBeInTheDocument();
    fireEvent.doubleClick(screen.getByText("CUSTOM"));
    const input = screen.getByLabelText("Session name") as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe("CUSTOM");
  });

  it("blurring with a new trimmed name calls onRename and exits edit mode", () => {
    const onRename = vi.fn();
    render(<SessionPane {...baseProps} onRename={onRename} session={makeSession({ name: "OLD" })} />);
    fireEvent.doubleClick(screen.getByText("OLD"));
    const input = screen.getByLabelText("Session name");
    fireEvent.change(input, { target: { value: "  NEW  " } });
    fireEvent.blur(input);
    expect(onRename).toHaveBeenCalledWith("NEW");
    expect(screen.queryByLabelText("Session name")).not.toBeInTheDocument();
  });

  it("pressing Enter commits the rename and exits edit mode", () => {
    const onRename = vi.fn();
    render(<SessionPane {...baseProps} onRename={onRename} session={makeSession({ name: "OLD" })} />);
    fireEvent.doubleClick(screen.getByText("OLD"));
    const input = screen.getByLabelText("Session name");
    fireEvent.change(input, { target: { value: "RENAMED" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledWith("RENAMED");
    expect(screen.queryByLabelText("Session name")).not.toBeInTheDocument();
  });

  it("renaming to exactly the default label clears the custom name with onRename('')", () => {
    const onRename = vi.fn();
    render(
      <SessionPane
        {...baseProps}
        onRename={onRename}
        session={makeSession({ kind: "terminal", name: "CUSTOM" })}
      />,
    );
    fireEvent.doubleClick(screen.getByText("CUSTOM"));
    const input = screen.getByLabelText("Session name");
    fireEvent.change(input, { target: { value: "SHELL" } });
    fireEvent.blur(input);
    expect(onRename).toHaveBeenCalledWith("");
  });

  it("pressing Escape exits edit mode without calling onRename", () => {
    const onRename = vi.fn();
    render(<SessionPane {...baseProps} onRename={onRename} session={makeSession({ name: "OLD" })} />);
    fireEvent.doubleClick(screen.getByText("OLD"));
    const input = screen.getByLabelText("Session name");
    fireEvent.change(input, { target: { value: "DISCARDED" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Session name")).not.toBeInTheDocument();
  });
});

describe("SessionPane status badge", () => {
  it("renders status badge with text 'working' when status is working", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "working" })} />);
    expect(screen.getByText("working")).toBeInTheDocument();
  });

  it("renders status badge when status is blocked", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(screen.getByText("blocked")).toBeInTheDocument();
  });

  it("renders status badge when status is done", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "done" })} />);
    expect(screen.getByText("done")).toBeInTheDocument();
  });

  it("renders status badge when status is exited", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "exited" })} />);
    expect(screen.getByText("exited")).toBeInTheDocument();
  });

  it("does not render status badge when status is idle", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "idle" })} />);
    expect(screen.queryByText("idle")).not.toBeInTheDocument();
  });
});

describe("SessionPane watch kind", () => {
  it("renders the WATCH label when session.kind is 'watch'", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch" })} />);
    expect(screen.getByText("WATCH")).toBeInTheDocument();
  });

  it("passes kind and watchSessionId through to Terminal", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ kind: "watch", watchSessionId: "some-id" })}
      />,
    );
    const calls = vi.mocked(Terminal).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ kind: "watch", watchSessionId: "some-id" });
  });
});

describe("SessionPane script kind", () => {
  it("renders the TOOL label when session.kind is 'script'", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "script" })} />);
    expect(screen.getByText("TOOL")).toBeInTheDocument();
  });

  it("uses session.name instead of the TOOL fallback when a name is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "script", name: "dev" })} />);
    expect(screen.getByText("dev")).toBeInTheDocument();
    expect(screen.queryByText("TOOL")).not.toBeInTheDocument();
  });
});

describe("SessionPane log kind", () => {
  it("renders the LOG label when session.kind is 'log'", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "log" })} />);
    expect(screen.getByText("LOG")).toBeInTheDocument();
  });

  it("uses session.name instead of the LOG fallback when a name is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "log", name: "tail" })} />);
    expect(screen.getByText("tail")).toBeInTheDocument();
    expect(screen.queryByText("LOG")).not.toBeInTheDocument();
  });
});

describe("SessionPane preview kind", () => {
  it("renders the PREVIEW label when session.kind is 'preview'", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "preview" })} />);
    expect(screen.getByText("PREVIEW")).toBeInTheDocument();
  });

  it("renders PreviewPaneBody instead of Terminal for the preview kind", () => {
    vi.mocked(Terminal).mockClear();
    render(<SessionPane {...baseProps} session={makeSession({ kind: "preview" })} />);
    expect(screen.getByTestId("preview-pane-body")).toBeInTheDocument();
    expect(vi.mocked(Terminal)).not.toHaveBeenCalled();
  });

  it("passes session.previewUrl, workspaceId, and visible through to PreviewPaneBody", () => {
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        visible={false}
        session={makeSession({ kind: "preview", previewUrl: "http://localhost:5173" })}
      />,
    );
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ url: "http://localhost:5173", workspaceId: "ws-7", visible: false });
  });

  it("passes session.sessionId as paneId to PreviewPaneBody", () => {
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        session={makeSession({ kind: "preview", sessionId: "session-abc" })}
      />,
    );
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ paneId: "session-abc" });
  });

  it("passes distinct paneId props for two preview panes sharing the same workspaceId", () => {
    const { rerender } = render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        session={makeSession({ kind: "preview", sessionId: "session-a" })}
      />,
    );
    let calls = vi.mocked(PreviewPaneBody).mock.calls;
    expect(calls[calls.length - 1]?.[0]).toMatchObject({ paneId: "session-a" });

    rerender(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        session={makeSession({ kind: "preview", sessionId: "session-b" })}
      />,
    );
    calls = vi.mocked(PreviewPaneBody).mock.calls;
    expect(calls[calls.length - 1]?.[0]).toMatchObject({ paneId: "session-b" });
  });

  it("passes the workspace's detected dev-server url through to PreviewPaneBody", () => {
    mockPreviewDetections.current = { "ws-7": "http://localhost:5173" };
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        session={makeSession({ kind: "preview" })}
      />,
    );
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ detectedUrl: "http://localhost:5173" });
  });

  it("passes null detectedUrl to PreviewPaneBody when there is no detection for the workspace", () => {
    mockPreviewDetections.current = {};
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        session={makeSession({ kind: "preview" })}
      />,
    );
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ detectedUrl: null });
  });

  it("passes the workspace's remoteHost through to PreviewPaneBody", () => {
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-7"
        remoteHost="myhost"
        session={makeSession({ kind: "preview" })}
      />,
    );
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const call = calls[calls.length - 1]?.[0];
    expect(call).toMatchObject({ remoteHost: "myhost" });
  });

  it("calls openPreviewPane when PreviewPaneBody's onOpenUrl fires", () => {
    render(<SessionPane {...baseProps} workspaceId="ws-1" session={makeSession({ kind: "preview" })} />);
    const calls = vi.mocked(PreviewPaneBody).mock.calls;
    const onOpenUrl = calls[calls.length - 1]![0].onOpenUrl as (url: string) => void;
    onOpenUrl("http://localhost:3000");
    expect(mockOpenPreviewPane).toHaveBeenCalledWith("ws-1", "http://localhost:3000");
  });

  it("hides the Reset and Export transcript buttons for the preview kind", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "preview" })} />);
    openOverflow();
    expect(screen.queryByRole("button", { name: /reset session/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /export transcript/i })).not.toBeInTheDocument();
  });
});

describe("SessionPane file kind", () => {
  beforeEach(() => {
    vi.mocked(Terminal).mockClear();
    vi.mocked(CodeViewer).mockClear();
    mockOpenFile.mockClear();
    mockWorkspaces.current = [];
  });

  it("renders CodeViewer instead of Terminal for a file-kind session", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ kind: "file", name: "App.tsx", filePath: "/repo/src/App.tsx" })}
      />,
    );
    expect(CodeViewer).toHaveBeenCalledWith(
      expect.objectContaining({ filename: "App.tsx", path: "/repo/src/App.tsx", hideHeader: true }),
      undefined,
    );
    expect(Terminal).not.toHaveBeenCalled();
  });

  it("uses session.name as the label, same as other kinds", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file", name: "App.tsx" })} />);
    expect(screen.getByText("App.tsx")).toBeInTheDocument();
  });

  it("renders the FILE label when session.kind is 'file' and no name is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file" })} />);
    expect(screen.getByText("FILE")).toBeInTheDocument();
  });

  it("hides the Reset and Export buttons for a file-kind session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file", name: "App.tsx" })} />);
    openOverflow();
    expect(screen.queryByRole("button", { name: /reset session/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /export transcript/i })).not.toBeInTheDocument();
  });

  it("still shows Reset and Export buttons for non-file kinds", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent" })} />);
    openOverflow();
    expect(screen.getByRole("button", { name: /reset session/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /export transcript/i })).toBeInTheDocument();
  });

  it("passes an onWikilinkClick that resolves the path against the workspace folder and calls openFile", () => {
    mockWorkspaces.current = [{ id: "ws-1", folder: "/repo" }];
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-1"
        session={makeSession({ kind: "file", name: "App.tsx", filePath: "/repo/src/App.tsx" })}
      />,
    );
    const onWikilinkClick = vi.mocked(CodeViewer).mock.calls[0][0].onWikilinkClick;
    onWikilinkClick?.("designs/cross-service-hmac-request-signing");
    expect(mockOpenFile).toHaveBeenCalledWith("ws-1", {
      name: "cross-service-hmac-request-signing.md",
      path: "/repo/designs/cross-service-hmac-request-signing.md",
    });
  });

  it("does not call openFile when the wikilink path would escape the workspace root", () => {
    mockWorkspaces.current = [{ id: "ws-1", folder: "/repo" }];
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-1"
        session={makeSession({ kind: "file", name: "App.tsx", filePath: "/repo/src/App.tsx" })}
      />,
    );
    const onWikilinkClick = vi.mocked(CodeViewer).mock.calls[0][0].onWikilinkClick;
    onWikilinkClick?.("../../etc/passwd");
    expect(mockOpenFile).not.toHaveBeenCalled();
  });

  it("passes no onWikilinkClick when the workspace's folder is unknown", () => {
    mockWorkspaces.current = [];
    render(
      <SessionPane
        {...baseProps}
        workspaceId="ws-missing"
        session={makeSession({ kind: "file", name: "App.tsx", filePath: "/repo/src/App.tsx" })}
      />,
    );
    expect(vi.mocked(CodeViewer).mock.calls[0][0].onWikilinkClick).toBeUndefined();
  });
});

describe("SessionPane control handoff", () => {
  afterEach(() => {
    mockMachineState.machineId = null;
    mockBackendClient.takeControl.mockReset();
  });

  function applyControlChange(state: { isController: boolean; ownerMachineId: string | null }) {
    const calls = vi.mocked(Terminal).mock.calls;
    const onControlChange = calls[calls.length - 1]?.[0].onControlChange as
      | ((s: typeof state) => void)
      | undefined;
    act(() => onControlChange?.(state));
  }

  it("does not render the handoff bar before any control state is known", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);
    expect(screen.queryByText("WATCHING (READ-ONLY)")).not.toBeInTheDocument();
    expect(screen.queryByText("IN CONTROL")).not.toBeInTheDocument();
  });

  it("does not render the handoff bar for a non-watch pane", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent" })} />);
    applyControlChange({ isController: false, ownerMachineId: null });
    expect(screen.queryByText("WATCHING (READ-ONLY)")).not.toBeInTheDocument();
  });

  it("shows 'watching' when this connection is not the controller", () => {
    mockMachineState.machineId = "machine-1";
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);

    applyControlChange({ isController: false, ownerMachineId: null });

    expect(screen.getByText("WATCHING (READ-ONLY)")).toBeInTheDocument();
  });

  it("shows 'in control' when this connection is the controller", () => {
    mockMachineState.machineId = "machine-1";
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);

    applyControlChange({ isController: true, ownerMachineId: "machine-owner" });

    expect(screen.getByText("IN CONTROL")).toBeInTheDocument();
  });

  it("calls takeControl with this machine's id when 'Take control' is clicked", () => {
    mockMachineState.machineId = "machine-1";
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);
    applyControlChange({ isController: false, ownerMachineId: null });

    fireEvent.click(screen.getByRole("button", { name: "Take control" }));

    expect(mockBackendClient.takeControl).toHaveBeenCalledWith("sess-1", "machine-1");
  });

  it("calls takeControl with the owner's id when 'Release control' is clicked", () => {
    mockMachineState.machineId = "machine-1";
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);
    applyControlChange({ isController: true, ownerMachineId: "machine-owner" });

    fireEvent.click(screen.getByRole("button", { name: "Release control" }));

    expect(mockBackendClient.takeControl).toHaveBeenCalledWith("sess-1", "machine-owner");
  });

  it("disables 'Take control' when this machine is not paired", () => {
    mockMachineState.machineId = null;
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);
    applyControlChange({ isController: false, ownerMachineId: null });

    expect(screen.getByRole("button", { name: "Take control" })).toBeDisabled();
  });

  it("does not call takeControl when the session has no watchSessionId", () => {
    mockMachineState.machineId = "machine-1";
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch" })} />);
    applyControlChange({ isController: false, ownerMachineId: null });

    fireEvent.click(screen.getByRole("button", { name: "Take control" }));

    expect(mockBackendClient.takeControl).not.toHaveBeenCalled();
  });

  it("re-enables the button after takeControl rejects", async () => {
    mockMachineState.machineId = "machine-1";
    mockBackendClient.takeControl.mockRejectedValue(new Error("network error"));
    render(<SessionPane {...baseProps} session={makeSession({ kind: "watch", watchSessionId: "sess-1" })} />);
    applyControlChange({ isController: false, ownerMachineId: null });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Take control" }));
      await Promise.resolve();
    });

    expect(screen.getByRole("button", { name: "Take control" })).not.toBeDisabled();
  });
});

describe("SessionPane flag button", () => {
  it("renders a flag row in the overflow menu", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    expect(screen.getByRole("button", { name: /flag for follow-up/i })).toBeInTheDocument();
  });

  it("calls onFlag(true) when session is not flagged and the row is clicked", () => {
    const onFlag = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ flagged: false })} onFlag={onFlag} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /flag for follow-up/i }));
    expect(onFlag).toHaveBeenCalledWith(true);
  });

  it("calls onFlag(false) when session is flagged and the row is clicked", () => {
    const onFlag = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ flagged: true })} onFlag={onFlag} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /clear follow-up flag/i }));
    expect(onFlag).toHaveBeenCalledWith(false);
  });

  it("shows the filled-bookmark label when session is flagged", () => {
    render(<SessionPane {...baseProps} session={makeSession({ flagged: true })} />);
    openOverflow();
    expect(screen.getByRole("button", { name: /clear follow-up flag/i })).toBeInTheDocument();
  });
});

describe("SessionPane handoff note editor", () => {
  it("shows 'Add handoff note' in the overflow menu when no note is set", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    expect(screen.getByRole("button", { name: "Add handoff note" })).toBeInTheDocument();
  });

  it("shows 'Edit handoff note' with the active color when a note is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    openOverflow();
    const btn = screen.getByRole("button", { name: "Edit handoff note" });
    expect(btn.className).toMatch(/sky-400/);
  });

  it("pre-fills the popover textarea with the existing note when opened", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: "Edit handoff note" }));
    expect(screen.getByRole("textbox", { name: /handoff note/i })).toHaveValue("check the flaky test");
  });

  it("calls onSetHandoffNote with the edited text when Save is clicked", () => {
    const onSetHandoffNote = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession()} onSetHandoffNote={onSetHandoffNote} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: "Add handoff note" }));
    fireEvent.change(screen.getByLabelText(/handoff note/i), { target: { value: "watch the deploy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSetHandoffNote).toHaveBeenCalledWith("watch the deploy");
  });

  it("calls onSetHandoffNote with an empty string when the note is cleared and saved", () => {
    const onSetHandoffNote = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "old note" })} onSetHandoffNote={onSetHandoffNote} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: "Edit handoff note" }));
    fireEvent.change(screen.getByRole("textbox", { name: /handoff note/i }), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSetHandoffNote).toHaveBeenCalledWith("");
  });
});

describe("SessionPane handoff note banner", () => {
  it("renders the banner when session.handoffNote is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    expect(screen.getByRole("status")).toHaveTextContent("check the flaky test");
  });

  it("does not render the banner when session.handoffNote is unset", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("hides the banner for the current render when dismissed, without clearing the note", () => {
    const onSetHandoffNote = vi.fn();
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ handoffNote: "check the flaky test" })}
        onSetHandoffNote={onSetHandoffNote}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss handoff note" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(onSetHandoffNote).not.toHaveBeenCalled();
  });

  it("reappears with the new note after being dismissed once the note content changes", () => {
    const { rerender } = render(
      <SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss handoff note" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    rerender(<SessionPane {...baseProps} session={makeSession({ handoffNote: "watch the deploy" })} />);

    expect(screen.getByRole("status")).toHaveTextContent("watch the deploy");
  });
});

describe("SessionPane linked ticket badge", () => {
  beforeEach(() => {
    mockOpenUrl.mockReset();
  });

  it("renders nothing when the session has no linked ticket", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(screen.queryByTitle(/^Open /)).not.toBeInTheDocument();
  });

  it("shows the ticket key when linked", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ linkedTicket: { connectionId: "c1", provider: "gitlab", key: "PROJ-1", url: "https://gl/1" } })}
      />,
    );
    expect(screen.getByTitle("Open PROJ-1")).toHaveTextContent("PROJ-1");
  });

  it("opens the ticket URL when clicked", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ linkedTicket: { connectionId: "c1", provider: "gitlab", key: "PROJ-1", url: "https://gl/1" } })}
      />,
    );
    fireEvent.click(screen.getByTitle("Open PROJ-1"));
    expect(mockOpenUrl).toHaveBeenCalledWith("https://gl/1");
  });
});

describe("SessionPane derived pane identity", () => {
  it("shows the repo/folder short name when there is a live cwd but no linked ticket", () => {
    render(<SessionPane {...baseProps} session={makeSession({ liveCwd: "/home/user/atelier-ai" })} />);
    expect(screen.getByTitle("atelier-ai")).toHaveTextContent("atelier-ai");
  });

  it("prefers the linked ticket key over the live cwd", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({
          liveCwd: "/home/user/atelier-ai",
          linkedTicket: { connectionId: "c1", provider: "gitlab", key: "PROJ-1", url: "https://gl/1" },
        })}
      />,
    );
    expect(screen.getByTitle("Open PROJ-1")).toHaveTextContent("PROJ-1");
    expect(screen.queryByText("atelier-ai")).not.toBeInTheDocument();
  });

  it("shows neither a ticket nor a repo badge when there is no ticket and no live cwd", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(screen.queryByTitle(/^Open /)).not.toBeInTheDocument();
    expect(screen.queryByTitle("atelier-ai")).not.toBeInTheDocument();
  });

  it("renders an accent strip colored from the derived identity", () => {
    const { container } = render(
      <SessionPane {...baseProps} session={makeSession({ liveCwd: "/home/user/atelier-ai" })} />,
    );
    const strip = container.querySelector(".w-\\[3px\\]") as HTMLElement | null;
    expect(strip).not.toBeNull();
    expect(strip!.style.backgroundColor).toBeTruthy();
  });

  it("renders no accent strip when there is no derived identity", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(container.querySelector(".w-\\[3px\\]")).toBeNull();
  });
});

describe("SessionPane mute button", () => {
  it("shows the Mute notifications row for an unmuted session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ muted: false })} />);
    openOverflow();
    expect(screen.getByRole("button", { name: /^Mute notifications$/ })).toBeInTheDocument();
  });

  it("calls onMute(true) when session is not muted and the row is clicked", () => {
    const onMute = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ muted: false })} onMute={onMute} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /^Mute notifications$/ }));
    expect(onMute).toHaveBeenCalledWith(true);
  });

  it("calls onMute(false) when session is muted and the row is clicked", () => {
    const onMute = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ muted: true })} onMute={onMute} />);
    openOverflow();
    fireEvent.click(screen.getByRole("button", { name: /^Unmute notifications$/ }));
    expect(onMute).toHaveBeenCalledWith(false);
  });

  it("shows the Unmute notifications row for a muted session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ muted: true })} />);
    openOverflow();
    expect(screen.getByRole("button", { name: /^Unmute notifications$/ })).toBeInTheDocument();
  });
});

describe("SessionPane drop-zone overlay", () => {
  afterEach(() => {
    mockDndContext.active = null;
    mockDndContext.over = null;
  });

  it("shows no overlay when nothing is being dragged", () => {
    const { queryByTestId } = render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("shows no overlay when this pane is the one being dragged, not the target", () => {
    mockDndContext.active = { id: "s1", rect: { current: { translated: { left: 0, top: 0, width: 10, height: 10 } } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { queryByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("shows an edge overlay when another pane is dragged over this one near an edge", () => {
    mockDndContext.active = { id: "other", rect: { current: { translated: { left: 0, top: 40, width: 10, height: 10 } } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { getByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/left-0/);
  });

  it("shows a center overlay when the dragged pane hovers the middle", () => {
    mockDndContext.active = { id: "other", rect: { current: { translated: { left: 45, top: 45, width: 10, height: 10 } } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { getByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/inset-0/);
  });

  it("shows no overlay when this pane is the target but the drag rect has not been measured yet", () => {
    mockDndContext.active = { id: "other", rect: { current: { translated: null } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { queryByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });
});

describe("SessionPane onFirstSubmit", () => {
  it("forwards onFirstSubmit to Terminal", () => {
    const onFirstSubmit = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession()} onFirstSubmit={onFirstSubmit} />);
    expect(Terminal).toHaveBeenCalledWith(expect.objectContaining({ onFirstSubmit }), undefined);
  });
});

describe("SessionPane agentSessionStarted", () => {
  it("forwards session.agentSessionStarted to Terminal", () => {
    render(<SessionPane {...baseProps} session={makeSession({ agentSessionStarted: true })} />);
    expect(Terminal).toHaveBeenCalledWith(expect.objectContaining({ agentSessionStarted: true }), undefined);
  });

  it("forwards undefined when the session has never started", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(Terminal).toHaveBeenCalledWith(expect.objectContaining({ agentSessionStarted: undefined }), undefined);
  });
});

describe("SessionPane file drag-and-drop", () => {
  const FILE_DRAG_MIME = "application/x-atelier-file-path";

  beforeEach(() => {
    mockInsertText.mockClear();
  });

  function fakeDataTransfer(types: string[], data: Record<string, string> = {}) {
    return {
      types,
      getData: (type: string) => data[type] ?? "",
      dropEffect: "none",
    };
  }

  it("shows the center overlay on dragenter of a dragged file path", () => {
    const { getByTestId, container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    fireEvent.dragEnter(container.firstChild as Element, {
      dataTransfer: fakeDataTransfer([FILE_DRAG_MIME]),
    });
    expect(getByTestId("pane-drop-zone").className).toMatch(/inset-0/);
  });

  it("does not show the overlay on dragenter of an unrelated drag (e.g. a URL)", () => {
    const { queryByTestId, container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    fireEvent.dragEnter(container.firstChild as Element, {
      dataTransfer: fakeDataTransfer(["text/uri-list"], { "text/uri-list": "https://example.com" }),
    });
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("clears the overlay on dragleave", () => {
    const { queryByTestId, container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer([FILE_DRAG_MIME]) });
    fireEvent.dragLeave(root, { dataTransfer: fakeDataTransfer([FILE_DRAG_MIME]) });
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("keeps the overlay shown through a bubbled dragenter/dragleave pair (depth counter, not a boolean)", () => {
    // Regression test for the flicker bug: a child element's dragenter/dragleave
    // bubbles to the root while the cursor moves within the pane during a drag.
    // A plain boolean toggle would hide the overlay after the first dragleave
    // even though the drag is still over the pane overall.
    const { getByTestId, queryByTestId, container } = render(
      <SessionPane {...baseProps} session={makeSession()} />,
    );
    const root = container.firstChild as Element;
    const dt = fakeDataTransfer([FILE_DRAG_MIME]);

    fireEvent.dragEnter(root, { dataTransfer: dt }); // depth 0 -> 1 (root)
    fireEvent.dragEnter(root, { dataTransfer: dt }); // depth 1 -> 2 (bubbled child enter)
    fireEvent.dragLeave(root, { dataTransfer: dt }); // depth 2 -> 1 (bubbled child leave)
    expect(getByTestId("pane-drop-zone")).toBeInTheDocument();

    fireEvent.dragLeave(root, { dataTransfer: dt }); // depth 1 -> 0 (drag truly leaves)
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("prevents default and requests a copy dropEffect on dragover of a dragged file path", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const dataTransfer = fakeDataTransfer([FILE_DRAG_MIME]);
    const event = fireEvent.dragOver(container.firstChild as Element, { dataTransfer });
    expect(event).toBe(false); // fireEvent returns false when preventDefault was called
    expect(dataTransfer.dropEffect).toBe("copy");
  });

  it("does not prevent default on dragover of an unrelated drag", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const event = fireEvent.dragOver(container.firstChild as Element, {
      dataTransfer: fakeDataTransfer(["text/uri-list"]),
    });
    expect(event).toBe(true);
  });

  it("clears the overlay on drop and does not throw when the terminal isn't mounted (e.g. a file-viewer pane)", () => {
    // kind: "file" renders CodeViewer instead of Terminal, so termRef.current
    // stays null — this is the real null-ref case handleFileDrop's optional
    // chaining guards against (kind: "agent" always has a live Terminal ref).
    const { queryByTestId, container } = render(
      <SessionPane {...baseProps} session={makeSession({ kind: "file", filePath: "/tmp/readme.md" })} />,
    );
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer([FILE_DRAG_MIME]) });
    expect(() =>
      fireEvent.drop(root, {
        dataTransfer: fakeDataTransfer([FILE_DRAG_MIME], { [FILE_DRAG_MIME]: "/home/user/project/file.txt" }),
      }),
    ).not.toThrow();
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
    expect(mockInsertText).not.toHaveBeenCalled();
  });

  it("ignores a drop that doesn't carry a recognized file path", () => {
    const { queryByTestId, container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const root = container.firstChild as Element;
    fireEvent.dragEnter(root, { dataTransfer: fakeDataTransfer([FILE_DRAG_MIME]) });
    fireEvent.drop(root, { dataTransfer: fakeDataTransfer(["text/plain"], { "text/plain": "hello" }) });
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
    expect(mockInsertText).not.toHaveBeenCalled();
  });

  it("inserts the quoted dropped path into the terminal on a valid drop", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const path = "/home/user/My Project/file.txt";
    fireEvent.drop(container.firstChild as Element, {
      dataTransfer: fakeDataTransfer([FILE_DRAG_MIME], { [FILE_DRAG_MIME]: path }),
    });
    expect(mockInsertText).toHaveBeenCalledWith(quotePathForShell(path));
  });

  it("prevents default on a valid recognized-path drop", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const event = fireEvent.drop(container.firstChild as Element, {
      dataTransfer: fakeDataTransfer([FILE_DRAG_MIME], { [FILE_DRAG_MIME]: "/home/user/file.txt" }),
    });
    expect(event).toBe(false); // fireEvent returns false when preventDefault was called
  });

  it("does not prevent default on a drop without a recognized path", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const event = fireEvent.drop(container.firstChild as Element, {
      dataTransfer: fakeDataTransfer(["text/plain"], { "text/plain": "hello" }),
    });
    expect(event).toBe(true);
  });
});
