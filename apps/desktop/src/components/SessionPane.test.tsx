import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { useImperativeHandle } from "react";
import { screen, fireEvent, act } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { SessionPane } from "./SessionPane";
import { Terminal } from "@/components/Terminal";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { quotePathForShell } from "@/lib/terminalInput";
import { invoke } from "@tauri-apps/api/core";
import type { Session } from "@/store/workspaces";

const mockDndContext = vi.hoisted(() => ({
  active: null as null | { id: string; rect: { current: { translated: { left: number; top: number; width: number; height: number } | null } } },
  over: null as null | { id: string; rect: { left: number; top: number; width: number; height: number } },
}));

const mockUseDraggable = vi.hoisted(() =>
  vi.fn(() => ({
    attributes: { "data-dnd-attributes": "" },
    listeners: { "data-dnd-listeners": "" } as Record<string, unknown>,
    setNodeRef: vi.fn(),
    transform: null,
    isDragging: false,
  })),
);
vi.mock("@dnd-kit/core", () => ({
  useDraggable: mockUseDraggable,
  useDroppable: () => ({
    setNodeRef: vi.fn(),
    isOver: false,
  }),
  useDndContext: () => mockDndContext,
}));
vi.mock("@dnd-kit/utilities", () => ({
  CSS: { Translate: { toString: () => "" } },
}));
// Resolves rather than returning undefined: the chat transport chains
// .catch() onto every invoke (see ChatSessionManager.kill).
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
// Backs useChatMessages' (and every other keyedBoundedListStore-based store's)
// persistence — unmocked, a real send()'s record() write hits the real
// @tauri-apps/plugin-store client, which has no Tauri runtime to talk to in
// jsdom.
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
const mockInsertText = vi.hoisted(() => vi.fn());
const mockFocus = vi.hoisted(() => vi.fn());
// The mock forwards its ref (React 19 ref-as-prop) to a spyable TerminalHandle so
// drop tests can assert insertText, PermissionGate can call getVisibleScreen, and
// focus-restore-on-resolve can be asserted via mockFocus.
vi.mock("@/components/Terminal", () => ({
  Terminal: vi.fn((props: { ref?: React.Ref<unknown> }) => {
    useImperativeHandle(props.ref, () => ({
      exportBuffer: () => "",
      focus: mockFocus,
      getVisibleScreen: mockGetVisibleScreen,
      insertText: mockInsertText,
    }));
    return null;
  }),
}));
vi.mock("@/components/organisms/CodeViewer", () => ({ CodeViewer: vi.fn(() => null) }));
// useUsageWarning pulls in useActiveWorkspace (not part of this file's own
// @/store/workspaces mock below), tauriTransport.onExit, window-focus
// listeners, and polling intervals — none of which this file's tests care
// about. Stubbed to a fixed "ok" indicator, same isolation as the Terminal/
// SessionManager mocks above.
vi.mock("@/lib/useUsageWarning", () => ({
  useUsageWarning: () => ({ source: "heuristic", level: "ok", percentOfPeak: 0, todayTokens: 0, peakTokens: 0, machine: "local" }),
}));
const mockWrite = vi.hoisted(() => vi.fn());
const mockKill = vi.hoisted(() => vi.fn());
vi.mock("@/lib/SessionManager", () => ({
  default: { write: mockWrite, kill: mockKill },
  // Real implementation needed here too — ChatSessionManager.ts (pulled in
  // transitively via SessionPane -> useChatSession -> ChatSessionManager)
  // calls this at module-load time to build its chat-event subscribers, so a
  // stub that just returns a no-op subscribe/unsubscribe pair is enough;
  // the fanout behavior itself is exercised in SessionManager.test.ts and
  // ChatSessionManager.test.ts, not here.
  createFanoutSubscriber: () => () => () => {},
}));
// PermissionGate now renders one button per real on-screen option, read via
// getScreen() — mocked Terminal.getVisibleScreen() returns a plain Yes/No
// screen so buttons named "Yes"/"No" render, and the keystroke computation
// itself is stubbed so click behavior can be exercised without depending on
// permissionKeystrokes' real parsing.
const mockGetVisibleScreen = vi.hoisted(() => vi.fn(() => "Do you want to proceed?\n❯ 1. Yes\n  2. No\n"));
const mockComputeOptionKeystrokes = vi.hoisted(() => vi.fn((): string | null => "1\r"));
const mockActionableOptions = vi.hoisted(() =>
  vi.fn(() => [
    { lineIndex: 1, label: "Yes", number: "1", isCursor: true },
    { lineIndex: 2, label: "No", number: "2", isCursor: false },
  ]),
);
vi.mock("@/lib/permissionKeystrokes", () => ({
  actionableOptions: mockActionableOptions,
  computeOptionKeystrokes: mockComputeOptionKeystrokes,
  parsePermissionPrompt: vi.fn(() => ({
    options: mockActionableOptions(),
    questionLine: "Do you want to proceed?",
  })),
}));

const mockOpenFile = vi.hoisted(() => vi.fn());
const mockWorkspaces = vi.hoisted(() => ({ current: [] as { id: string; folder: string }[] }));
const mockAttachHoverPtyId = vi.hoisted(() => ({ current: null as string | null }));
const mockSetChatTabActive = vi.hoisted(() => vi.fn());
const mockMarkClaudeSessionStarted = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: {
      openFile: typeof mockOpenFile;
      workspaces: { id: string; folder: string }[];
      attachHoverPtyId: string | null;
      setChatTabActive: typeof mockSetChatTabActive;
      markClaudeSessionStarted: typeof mockMarkClaudeSessionStarted;
    }) => unknown,
  ) =>
    sel({
      openFile: mockOpenFile,
      workspaces: mockWorkspaces.current,
      attachHoverPtyId: mockAttachHoverPtyId.current,
      setChatTabActive: mockSetChatTabActive,
      markClaudeSessionStarted: mockMarkClaudeSessionStarted,
    }),
}));

function makeSession(overrides?: Partial<Session>): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

// Reset/Export/Flag/Mute/Handoff-note live inside the header's
// overflow menu — open it before interacting with any of them.
function openOverflow() {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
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

  it("dismisses immediately once a real option button actually sends keystrokes, without waiting for a status change", () => {
    mockWrite.mockClear();
    mockComputeOptionKeystrokes.mockClear().mockReturnValue("1\r");
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(screen.getByText("Needs you")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Yes" }));

    // session.status is still "blocked" (the parent hasn't changed it) — the
    // bar must disappear anyway, from the click alone.
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument();
    expect(mockWrite).toHaveBeenCalledWith("s1:0", "1\r");
  });

  it("restores focus to the terminal once a real option button resolves the prompt, for the active pane", () => {
    mockWrite.mockClear();
    mockFocus.mockClear();
    mockComputeOptionKeystrokes.mockClear().mockReturnValue("1\r");
    render(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked" })} />);

    fireEvent.click(screen.getByRole("button", { name: "Yes" }));

    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it("does not steal focus back to the terminal for a background (inactive) pane", () => {
    mockWrite.mockClear();
    mockFocus.mockClear();
    mockComputeOptionKeystrokes.mockClear().mockReturnValue("1\r");
    render(<SessionPane {...baseProps} isActive={false} session={makeSession({ status: "blocked" })} />);

    fireEvent.click(screen.getByRole("button", { name: "Yes" }));

    expect(mockFocus).not.toHaveBeenCalled();
  });

  it("restores focus to the terminal when the gate disappears via a status change, not just a button click", () => {
    mockFocus.mockClear();
    const { rerender } = render(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked" })} />);
    expect(screen.getByText("Needs you")).toBeInTheDocument();

    rerender(<SessionPane {...baseProps} isActive session={makeSession({ status: "working" })} />);

    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  it("does not dismiss when the click couldn't compute keystrokes for the current screen", () => {
    mockWrite.mockClear();
    mockFocus.mockClear();
    mockComputeOptionKeystrokes.mockClear().mockReturnValue(null);
    render(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked" })} />);

    fireEvent.click(screen.getByRole("button", { name: "Yes" }));

    expect(screen.getByText("Needs you")).toBeInTheDocument();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(mockFocus).not.toHaveBeenCalled();
  });

  it("re-arms after a dismiss once a fresh 'blocked' event arrives", () => {
    mockWrite.mockClear();
    mockComputeOptionKeystrokes.mockClear().mockReturnValue("1\r");
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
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

describe("SessionPane status badge modifiers (#452)", () => {
  it("shows the background-activity badge for an active source", () => {
    const { container } = render(
      <SessionPane {...baseProps} session={makeSession({ status: "idle", backgroundActivity: ["workflow"] })} />,
    );
    expect(container.querySelector('[data-badge="background-activity"]')).not.toBeNull();
  });
  it("shows the scheduled badge when scheduled", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ scheduled: true })} />);
    expect(container.querySelector('[data-badge="scheduled"]')).not.toBeNull();
  });
  it("shows neither badge with no background activity and not scheduled", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(container.querySelector('[data-badge="background-activity"]')).toBeNull();
    expect(container.querySelector('[data-badge="scheduled"]')).toBeNull();
  });
});

describe("SessionPane attach hover highlight (#328)", () => {
  afterEach(() => {
    mockAttachHoverPtyId.current = null;
  });

  it("rings the pane when it is the hovered attach target", () => {
    mockAttachHoverPtyId.current = baseProps.ptyId;
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(container.querySelector('[data-attach-hover-target="true"]')).not.toBeNull();
  });

  it("does not ring a pane that isn't the hovered attach target", () => {
    mockAttachHoverPtyId.current = "some-other-pty";
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(container.querySelector("[data-attach-hover-target]")).toBeNull();
  });

  it("marks the pane as an attach-hover target even while a status ring also applies", () => {
    mockAttachHoverPtyId.current = baseProps.ptyId;
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(container.querySelector('[data-attach-hover-target="true"]')).not.toBeNull();
    // data-status-ring keeps reflecting the actual status regardless of the hover
    // highlight — it's a separate, test-only indicator of the status-driven ring.
    expect(container.querySelector('[data-status-ring="blocked"]')).not.toBeNull();
  });
});

describe("SessionPane header controls", () => {
  it("fullscreen toggle calls onToggleFullscreen", () => {
    const onToggleFullscreen = vi.fn();
    render(
      <SessionPane {...baseProps} onToggleFullscreen={onToggleFullscreen} session={makeSession()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fullscreen" }));
    expect(onToggleFullscreen).toHaveBeenCalledOnce();
  });

  it("shows an exit-fullscreen control when fullscreen", () => {
    render(<SessionPane {...baseProps} isFullscreen session={makeSession()} />);
    expect(screen.getByRole("button", { name: "Exit fullscreen" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fullscreen" })).not.toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("button", { name: "Split right" }));
    fireEvent.click(screen.getByRole("button", { name: "Split down" }));
    expect(onSplit.mock.calls).toEqual([["horizontal"], ["vertical"]]);
  });

  it("does not duplicate split down inside the overflow menu, since it's already a header button", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    expect(screen.getAllByRole("button", { name: /split down/i })).toHaveLength(1);
  });

  it("close button closes immediately without a dialog when idle", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "idle" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("close button closes immediately without a dialog when done", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "done" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("close button closes immediately without a dialog when exited", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "exited" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("close button opens a confirmation dialog when working", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "working" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("close button opens a confirmation dialog when blocked", () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "blocked" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("close button calls onClose after confirming when working", async () => {
    const onClose = vi.fn();
    render(<SessionPane {...baseProps} onClose={onClose} session={makeSession({ status: "working" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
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

  it("pressing Enter on the label enters edit mode pre-filled with the current label", () => {
    render(<SessionPane {...baseProps} session={makeSession({ name: "OLD" })} />);
    expect(screen.queryByLabelText("Session name")).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByText("OLD"), { key: "Enter" });
    const input = screen.getByLabelText("Session name") as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input.value).toBe("OLD");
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
      expect.objectContaining({
        filename: "App.tsx",
        path: "/repo/src/App.tsx",
        hideHeader: true,
        onClose: expect.any(Function),
      }),
      undefined,
    );
    expect(Terminal).not.toHaveBeenCalled();
  });

  it("closes the pane when CodeViewer's onClose is invoked", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ kind: "file", name: "App.tsx", filePath: "/repo/src/App.tsx", status: "idle" })}
      />,
    );
    const { onClose } = vi.mocked(CodeViewer).mock.calls[0][0];
    onClose?.();
    expect(baseProps.onClose).toHaveBeenCalledTimes(1);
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
    const btn = screen.getByRole("button", { name: "Edit handoff note" }) as HTMLElement;
    expect(btn.dataset.active).toBe("true");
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

describe("SessionPane derived pane identity", () => {
  it("shows the repo/folder short name when there is a live cwd", () => {
    render(<SessionPane {...baseProps} session={makeSession({ liveCwd: "/home/user/atelier-ai" })} />);
    expect(screen.getByTitle("atelier-ai")).toHaveTextContent("atelier-ai");
  });

  it("shows no repo badge when there is no live cwd", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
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

  it("marks the accent strip decorative since the identity is also shown as visible text", () => {
    const { container } = render(
      <SessionPane {...baseProps} session={makeSession({ liveCwd: "/home/user/atelier-ai" })} />,
    );
    const strip = container.querySelector(".w-\\[3px\\]") as HTMLElement | null;
    expect(strip!.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getByTitle("atelier-ai")).toHaveTextContent("atelier-ai");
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

describe("SessionPane header roving tabindex", () => {
  function headerButtons() {
    return {
      grip: screen.getByRole("button", { name: "Drag to reorder pane" }),
      split: screen.getByRole("button", { name: "Split right" }),
      splitDown: screen.getByRole("button", { name: "Split down" }),
      fullscreen: screen.getByRole("button", { name: "Fullscreen" }),
      close: screen.getByRole("button", { name: "Close session" }),
      more: screen.getByRole("button", { name: "More actions" }),
    };
  }

  it("only the drag handle is a tab stop initially; the other five controls are reachable via arrow keys, not Tab", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, split, splitDown, fullscreen, close, more } = headerButtons();
    expect(grip).toHaveAttribute("tabIndex", "0");
    expect(split).toHaveAttribute("tabIndex", "-1");
    expect(splitDown).toHaveAttribute("tabIndex", "-1");
    expect(fullscreen).toHaveAttribute("tabIndex", "-1");
    expect(close).toHaveAttribute("tabIndex", "-1");
    expect(more).toHaveAttribute("tabIndex", "-1");
  });

  it("ArrowRight moves the roving tab stop to the next control and focuses it", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, split } = headerButtons();
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(document.activeElement).toBe(split);
    expect(split).toHaveAttribute("tabIndex", "0");
    expect(grip).toHaveAttribute("tabIndex", "-1");
  });

  it("ArrowLeft wraps from the first control to the last", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, more } = headerButtons();
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(more);
    expect(more).toHaveAttribute("tabIndex", "0");
    expect(grip).toHaveAttribute("tabIndex", "-1");
  });

  it("ArrowRight wraps from the last control back to the first", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, more } = headerButtons();
    more.focus();
    fireEvent.keyDown(more, { key: "ArrowRight" });
    expect(document.activeElement).toBe(grip);
    expect(grip).toHaveAttribute("tabIndex", "0");
    expect(more).toHaveAttribute("tabIndex", "-1");
  });

  it("leaves the roving tab stop unchanged on keys other than ArrowLeft/ArrowRight", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip } = headerButtons();
    grip.focus();
    fireEvent.keyDown(grip, { key: "Enter" });
    expect(document.activeElement).toBe(grip);
    expect(grip).toHaveAttribute("tabIndex", "0");
  });

  it("leaves the roving tab stop and split shortcut alone when Ctrl+Alt+ArrowRight fires with a header control focused", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, split } = headerButtons();
    grip.focus();
    // Ctrl+Alt+ArrowRight is the global split-pane shortcut (useGlobalShortcuts) —
    // it must not also move the roving tab stop while a header control has focus.
    fireEvent.keyDown(grip, { key: "ArrowRight", ctrlKey: true, altKey: true });
    expect(document.activeElement).toBe(grip);
    expect(grip).toHaveAttribute("tabIndex", "0");
    expect(split).toHaveAttribute("tabIndex", "-1");
  });

  it("moving focus to a control by click alone (no arrow key) also moves the roving tab stop", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, close } = headerButtons();
    // A mouse click focuses the button natively even though tabIndex is -1;
    // that focus alone — with no keydown at all — must claim the roving stop
    // so a later Tab-out/Tab-in returns here, not to the grip.
    fireEvent.focus(close);
    expect(close).toHaveAttribute("tabIndex", "0");
    expect(grip).toHaveAttribute("tabIndex", "-1");
  });

  it("ArrowLeft moves the roving tab stop to the previous control from a middle index", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { splitDown, fullscreen } = headerButtons();
    fullscreen.focus();
    fireEvent.keyDown(fullscreen, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(splitDown);
    expect(splitDown).toHaveAttribute("tabIndex", "0");
    expect(fullscreen).toHaveAttribute("tabIndex", "-1");
  });

  it("stays a valid roving control when fullscreen, even though dnd-kit's attributes/listeners aren't spread", () => {
    render(<SessionPane {...baseProps} isFullscreen session={makeSession()} />);
    const grip = screen.getByRole("button", { name: "Drag to reorder pane" });
    const split = screen.getByRole("button", { name: "Split right" });
    expect(grip).not.toHaveAttribute("data-dnd-attributes");
    expect(grip).not.toHaveAttribute("data-dnd-listeners");
    expect(grip).toHaveAttribute("tabIndex", "0");
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(document.activeElement).toBe(split);
  });

  it("runs dnd-kit's own onKeyDown listener before the roving handler on the drag handle", () => {
    const dragOnKeyDown = vi.fn();
    mockUseDraggable.mockReturnValueOnce({
      attributes: { "data-dnd-attributes": "" },
      listeners: { "data-dnd-listeners": "", onKeyDown: dragOnKeyDown },
      setNodeRef: vi.fn(),
      transform: null,
      isDragging: false,
    });
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip, split } = headerButtons();
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(dragOnKeyDown).toHaveBeenCalledOnce();
    // dnd-kit didn't claim the key (no preventDefault), so the roving handler still runs.
    expect(document.activeElement).toBe(split);
  });

  it("skips the roving handler on the drag handle once dnd-kit's own listener has claimed the key", () => {
    const dragOnKeyDown = vi.fn((e: React.KeyboardEvent) => e.preventDefault());
    mockUseDraggable.mockReturnValueOnce({
      attributes: { "data-dnd-attributes": "" },
      listeners: { "data-dnd-listeners": "", onKeyDown: dragOnKeyDown },
      setNodeRef: vi.fn(),
      transform: null,
      isDragging: false,
    });
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const { grip } = headerButtons();
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(dragOnKeyDown).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(grip);
    expect(grip).toHaveAttribute("tabIndex", "0");
  });
});

describe("SessionPane group label", () => {
  it("exposes a group role with a pane label including the label and status", () => {
    const { container } = render(
      <SessionPane {...baseProps} session={makeSession({ status: "working", name: "MyPane" })} />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root).toHaveAttribute("role", "group");
    expect(root).toHaveAttribute("aria-label", "Pane MyPane, working");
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

describe("SessionPane chat mode", () => {
  beforeEach(() => {
    mockKill.mockClear();
    vi.mocked(Terminal).mockClear();
  });

  function chatTab() {
    return screen.getByRole("tab", { name: /chat/i });
  }

  it("offers a Chat tab for an agent whose capabilities include chat mode", () => {
    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    expect(chatTab()).toBeInTheDocument();
  });

  it("offers no Chat tab for an agent without chat-mode support", () => {
    render(<SessionPane {...baseProps} agentId="opencode" session={makeSession({ kind: "agent" })} />);
    expect(screen.queryByRole("tab", { name: /chat/i })).not.toBeInTheDocument();
    expect(Terminal).toHaveBeenCalled();
  });

  it("offers no Chat tab for a remote session, which chat mode can't drive", () => {
    render(
      <SessionPane {...baseProps} agentId="claude" remoteHost="myserver" session={makeSession({ kind: "agent" })} />,
    );
    expect(screen.queryByRole("tab", { name: /chat/i })).not.toBeInTheDocument();
  });

  it("reopens on the Chat tab when the session's last-shown tab was Chat, instead of always starting on Terminal", () => {
    render(
      <SessionPane
        {...baseProps}
        agentId="claude"
        session={makeSession({ kind: "agent", chatTabActive: true })}
      />,
    );
    expect(screen.getByRole("tab", { name: /chat/i })).toHaveAttribute("aria-selected", "true");
    expect(document.getElementById("chat-composer-input")).not.toBeNull();
  });

  it("persists which tab is active on switch, so a later remount can restore it", () => {
    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    fireEvent.click(chatTab());
    expect(mockSetChatTabActive).toHaveBeenCalledWith("ws-1", "s1", true);

    fireEvent.click(screen.getByRole("tab", { name: /terminal/i }));
    expect(mockSetChatTabActive).toHaveBeenCalledWith("ws-1", "s1", false);
  });

  it("kills the terminal's pty when switching to Chat, so only one live process drives the session", () => {
    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    fireEvent.click(chatTab());
    expect(mockKill).toHaveBeenCalledWith(baseProps.ptyId);
  });

  it("unmounts the Terminal once Chat is active", () => {
    const { container } = render(
      <SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />,
    );
    fireEvent.click(chatTab());
    expect(container.querySelector("#chat-composer-input")).not.toBeNull();
  });

  it("does not kill the pty again when switching back to Terminal", () => {
    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    fireEvent.click(chatTab());
    mockKill.mockClear();
    fireEvent.click(screen.getByRole("tab", { name: /terminal/i }));
    expect(mockKill).not.toHaveBeenCalled();
  });

  it("lets the model be switched live in chat mode, independent of the pane's configured model", () => {
    // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};

    render(
      <SessionPane
        {...baseProps}
        agentId="claude"
        session={makeSession({ kind: "agent", launchOptions: { model: "opus" } })}
      />,
    );
    fireEvent.click(chatTab());
    const modelCombobox = screen.getByRole("combobox", { name: "Model" });
    expect(modelCombobox).toHaveTextContent("Opus");

    fireEvent.click(modelCombobox);
    fireEvent.click(screen.getByRole("option", { name: "Sonnet" }));
    expect(modelCombobox).toHaveTextContent("Sonnet");
  });

  it("lets the permission mode be switched live in chat mode", () => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};

    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    fireEvent.click(chatTab());
    const modeCombobox = screen.getByRole("combobox", { name: "Permission mode" });
    expect(modeCombobox).toHaveTextContent("Plan");

    fireEvent.click(modeCombobox);
    fireEvent.click(screen.getByRole("option", { name: "Accept edits" }));
    expect(modeCombobox).toHaveTextContent("Accept edits");
  });

  it("threads a sticky 'Bypass permissions' selection all the way to the spawned command's args, end-to-end (not just the display label) — the real, security-relevant path for this branch's most consequential new control", () => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};

    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    fireEvent.click(chatTab());

    const modeCombobox = screen.getByRole("combobox", { name: "Permission mode" });
    fireEvent.click(modeCombobox);
    fireEvent.click(screen.getByRole("option", { name: "Bypass permissions" }));
    expect(modeCombobox).toHaveTextContent("Bypass permissions");

    vi.mocked(invoke).mockClear();
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "do something" } });
    fireEvent.click(screen.getByLabelText("Send message"));

    const chatStartCall = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "chat_start");
    expect(chatStartCall).toBeDefined();
    const spawnedArgs = (chatStartCall?.[1] as { args: { args: string[] } }).args.args;
    expect(spawnedArgs.join(" ")).toContain("--permission-mode bypassPermissions");
  });

  it("threads the debug console toggle to chat_start's debugConsole param, end-to-end, without adding a raw --debug flag to the spawned args (that would swallow the prompt — see chat_debug_log.rs's inject_debug_file_arg)", () => {
    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    fireEvent.click(chatTab());

    fireEvent.click(screen.getByRole("button", { name: "Debug console" }));

    vi.mocked(invoke).mockClear();
    fireEvent.change(screen.getByLabelText("Message Claude"), { target: { value: "do something" } });
    fireEvent.click(screen.getByLabelText("Send message"));

    const chatStartCall = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "chat_start");
    expect(chatStartCall).toBeDefined();
    const startArgs = chatStartCall?.[1] as { args: { args: string[]; debugConsole?: boolean } };
    expect(startArgs.args.debugConsole).toBe(true);
    expect(startArgs.args.args.join(" ")).not.toContain("--debug");
  });

  it("does not let a blocked Terminal session's permission gate cover the Chat tab's tab rail and status strip (regression: the gate is an absolute overlay with no paneMode guard, reported live 2026-09-09)", () => {
    render(
      <SessionPane
        {...baseProps}
        agentId="claude"
        session={makeSession({ kind: "agent", status: "blocked" })}
      />,
    );
    expect(screen.getByText("Needs you")).toBeInTheDocument();

    fireEvent.click(chatTab());

    expect(screen.queryByText("Needs you")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Model" })).toBeInTheDocument();
  });

  it("renders the permission gate inside the content region, after the tab rail, not before it — so it can only ever overlay the terminal viewport, never the tab rail's own buttons (regression: anchored to the pane root, the gate used to sit on top of the Chat tab button even while still in Terminal mode, blocking the click — reported live 2026-09-09)", () => {
    const { container } = render(
      <SessionPane
        {...baseProps}
        agentId="claude"
        session={makeSession({ kind: "agent", status: "blocked" })}
      />,
    );
    const gate = screen.getByText("Needs you");
    const tabRailChatButton = chatTab();
    // The tab rail must come BEFORE the gate in DOM order — regardless of any
    // z-index, that's what makes the gate's own containing block start below
    // the tab rail's rendered box instead of the pane root (which is where
    // the tab rail itself starts).
    expect(gate.compareDocumentPosition(tabRailChatButton) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(container.contains(tabRailChatButton)).toBe(true);

    // The concrete functional regression: the tab must still be clickable
    // and actually switch panes while the gate is showing.
    fireEvent.click(tabRailChatButton);
    expect(screen.getByRole("combobox", { name: "Model" })).toBeInTheDocument();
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

describe("SessionPane starting indicator", () => {
  it("shows a starting indicator for a local agent session before the shell reports ready", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent", shellReady: undefined })} />);
    expect(screen.getByText("Starting…")).toBeInTheDocument();
  });

  it("shows a starting indicator for a local terminal session before the shell reports ready", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "terminal", shellReady: undefined })} />);
    expect(screen.getByText("Starting…")).toBeInTheDocument();
  });

  it("shows a connecting indicator (not a local starting one) once a remote host is set", () => {
    render(
      <SessionPane {...baseProps} session={makeSession({ kind: "terminal" })} remoteHost="myserver" />,
    );
    expect(screen.getByText("Connecting…")).toBeInTheDocument();
    expect(screen.queryByText("Starting…")).not.toBeInTheDocument();
  });

  it("hides the starting indicator once the session reports shellReady", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent", shellReady: true })} />);
    expect(screen.queryByText("Starting…")).not.toBeInTheDocument();
  });

  it("hides the starting indicator once the session has exited, even if never marked ready", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ kind: "agent", shellReady: undefined, status: "exited" })}
      />,
    );
    expect(screen.queryByText("Starting…")).not.toBeInTheDocument();
  });

  it("hides the connecting indicator for a remote terminal session once it has exited, even if never marked ready", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({ kind: "terminal", shellReady: undefined, status: "exited" })}
        remoteHost="myserver"
      />,
    );
    expect(screen.queryByText("Connecting…")).not.toBeInTheDocument();
  });

  it("never shows the starting indicator for a file-kind pane, which has no ready marker", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file" })} />);
    expect(screen.queryByText("Starting…")).not.toBeInTheDocument();
  });

  it("never obscures the terminal — no ancestor is absolutely positioned over it", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent", shellReady: undefined })} />);
    // A real ssh prompt (password/host-key) renders on the terminal itself; an
    // `absolute` overlay ancestor (the pre-fix design) would sit in front of
    // it and hide it. Regression guard for that specific shape, not just that
    // Terminal renders (which the old overlay also satisfied).
    expect(screen.getByText("Starting…").closest("[class*='absolute']")).toBeNull();
  });
});
