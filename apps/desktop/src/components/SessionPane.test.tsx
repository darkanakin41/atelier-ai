import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { useImperativeHandle } from "react";
import { act, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { save } from "@tauri-apps/plugin-dialog";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { SessionPane } from "./SessionPane";
import { Terminal } from "@/components/Terminal";
import { CodeViewer } from "@/components/organisms/CodeViewer";
import { SessionStatsChip } from "@/components/molecules/SessionStatsChip";
import { quotePathForShell } from "@/lib/terminalInput";
import { registerPromptAnswer, type AnswerOutcome } from "@/lib/terminalBufferRegistry";
import type { Session } from "@/store/workspaces";
import type { SessionAttention } from "@/lib/workspaceTypes";
import { useSessionStats } from "@/store/sessionStats";
import { useSettings } from "@/store/settings";
import type { SessionStats } from "@/lib/sessionStats";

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
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));
const mockInsertText = vi.hoisted(() => vi.fn());
const mockFocus = vi.hoisted(() => vi.fn());
const mockExportBuffer = vi.hoisted(() => vi.fn(() => ""));
// The mock forwards its ref (React 19 ref-as-prop) to a spyable TerminalHandle so
// drop tests can assert insertText.
vi.mock("@/components/Terminal", () => ({
  Terminal: vi.fn((props: { ref?: React.Ref<unknown> }) => {
    useImperativeHandle(props.ref, () => ({
      exportBuffer: mockExportBuffer,
      focus: mockFocus,
      insertText: mockInsertText,
    }));
    return null;
  }),
}));
const mockToast = vi.hoisted(() => Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: mockToast }));
const mockWriteText = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));
vi.mock("@/components/organisms/ChatView", () => ({ ChatView: vi.fn(() => <div>chat view</div>) }));
vi.mock("@/components/organisms/CodeViewer", () => ({ CodeViewer: vi.fn(() => null) }));
const { mockStatsRefresh } = vi.hoisted(() => ({ mockStatsRefresh: vi.fn() }));
vi.mock("@/lib/useSessionStatsRefresh", () => ({ useSessionStatsRefresh: mockStatsRefresh }));
vi.mock("@/components/molecules/SessionStatsChip", () => ({ SessionStatsChip: vi.fn(() => null) }));
const mockOpenFile = vi.hoisted(() => vi.fn());
const mockWorkspaces = vi.hoisted(() => ({ current: [] as { id: string; folder: string }[] }));
const mockAttachHoverPtyId = vi.hoisted(() => ({ current: null as string | null }));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (
    sel: (s: {
      openFile: typeof mockOpenFile;
      workspaces: { id: string; folder: string }[];
      attachHoverPtyId: string | null;
    }) => unknown,
  ) =>
    sel({
      openFile: mockOpenFile,
      workspaces: mockWorkspaces.current,
      attachHoverPtyId: mockAttachHoverPtyId.current,
    }),
}));

const headerWidth = vi.hoisted(() => ({ current: 600 }));
vi.mock("@/lib/useElementWidth", () => ({ useElementWidth: () => [() => {}, headerWidth.current] }));

function makeSession(overrides?: Partial<Session>): Session {
  return { sessionId: "s1", kind: "agent", status: "working", ...overrides };
}

// Reset/Export/Flag/Mute/Handoff-note live inside the header's
// overflow menu — open it before interacting with any of them.
function openOverflow() {
  fireEvent.keyDown(screen.getByRole("button", { name: "More actions" }), { key: "Enter" });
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
  covered: false,
  inActiveWorkspace: true,
};

describe("SessionPane status ring", () => {
  it("rings the pane in signal amber when blocked", () => {
    const { container } = render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    const pane = container.querySelector('[data-status-ring="blocked"]') as HTMLElement;
    expect(pane).not.toBeNull();
    expect(pane.style.boxShadow).toContain("signal-amber");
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

describe("SessionPane permission card", () => {
  const attention: SessionAttention = {
    id: "prompt-1",
    complete: true,
    tool: "Bash",
    command: "ls -la",
    options: ["Yes", "No"],
    summary: "Claude wants to run a Bash command",
    detail: "ls -la",
    capturedAt: 1234,
  };

  beforeEach(() => {
    mockFocus.mockClear();
    mockWriteText.mockClear();
  });

  it("renders the card with tool, summary, and command when blocked", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />);
    const card = screen.getByRole("region", { name: "Needs you" });
    expect(card).toHaveTextContent("Bash");
    expect(card).toHaveTextContent("Claude wants to run a Bash command");
    expect(card).toHaveTextContent("ls -la");
    expect(screen.getByRole("button", { name: "Focus terminal" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy prompt text" })).toBeInTheDocument();
  });

  it("does not render the card when the session is not blocked", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "working", attention })} />);
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
  });

  it("does not render the card when blocked without captured attention", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked" })} />);
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
  });

  it("copies the command to the clipboard", async () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy prompt text" }));
    await waitFor(() => expect(mockWriteText).toHaveBeenCalledWith("ls -la"));
  });

  it("focuses the terminal handle", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />);
    fireEvent.click(screen.getByRole("button", { name: "Focus terminal" }));
    expect(mockFocus).toHaveBeenCalledOnce();
  });

  it("keeps a dismissed card closed until the agent is no longer blocked", () => {
    const { rerender } = render(
      <SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />,
    );
    const show = (overrides: Partial<Session>) =>
      rerender(<SessionPane {...baseProps} session={makeSession(overrides)} />);
    const card = () => screen.queryByRole("region", { name: "Needs you" });
    fireEvent.click(screen.getByRole("button", { name: "Dismiss permission details" }));
    expect(card()).not.toBeInTheDocument();

    show({ status: "blocked", attention: { ...attention, id: "prompt-2", complete: false } });
    expect(card()).not.toBeInTheDocument();
    show({ status: "blocked", attention: undefined });
    show({ status: "blocked", attention: { ...attention, id: "prompt-3" } });
    expect(card()).not.toBeInTheDocument();

    show({ status: "working" });
    show({ status: "blocked", attention: { ...attention, id: "prompt-4" } });
    expect(card()).toBeInTheDocument();
  });

  it("still shows that the agent is waiting while the card is dismissed", () => {
    const { container } = render(
      <SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Dismiss permission details" }));
    expect(container.querySelector('[data-status-ring="blocked"]')).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /, Needs you$/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Needs you" })).toBeInTheDocument();
  });

  it("never shrinks the card while the agent is blocked, and starts again after", () => {
    let contentHeight = 120;
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => contentHeight);
    try {
      const { rerender } = render(
        <SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />,
      );
      const show = (overrides: Partial<Session>) =>
        rerender(<SessionPane {...baseProps} session={makeSession(overrides)} />);
      const card = () => screen.getByRole("region", { name: "Needs you" });
      expect(card().style.minHeight).toBe("120px");

      contentHeight = 60;
      show({ status: "blocked", attention: { ...attention, id: "prompt-2", complete: false } });
      expect(card().style.minHeight).toBe("120px");

      show({ status: "working" });
      show({ status: "blocked", attention: { ...attention, id: "prompt-3" } });
      expect(card().style.minHeight).toBe("60px");
    } finally {
      height.mockRestore();
    }
  });

  it("hides Copy prompt text when there is no command to copy", () => {
    render(
      <SessionPane
        {...baseProps}
        session={makeSession({
          status: "blocked",
          attention: { ...attention, tool: undefined, command: undefined, summary: "Claude needs you" },
        })}
      />,
    );
    expect(screen.queryByRole("button", { name: "Copy prompt text" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Focus terminal" })).toBeInTheDocument();
  });

  it("renders each parsed option as a button and marks the certified approval", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />);

    const group = screen.getByRole("group", { name: "Permission choices" });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /1\. Yes/ })).toHaveAttribute("aria-keyshortcuts", "Alt+1");
    expect(screen.getByRole("button", { name: /2\. No/ })).toHaveAttribute("aria-keyshortcuts", "Alt+2");
    expect(screen.getByRole("button", { name: /1\. Yes/ })).toHaveClass("bg-signal-amber/15");
    // The amber or red of the option itself is too faint for a hint this small.
    expect(screen.getByText("Alt+1")).toHaveClass("text-foreground");
  });

  describe("answer buttons", () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }));
    afterEach(() => void vi.useRealTimers());
    const pane = (id = "prompt-1") => (
      <SessionPane {...baseProps} session={makeSession({ status: "blocked", attention: { ...attention, id } })} />
    );
    const yes = () => screen.getByRole("button", { name: /1\. Yes/ });

    it("answer only the prompt that has been up for 500 ms, and lose focus to the next", () => {
      const answer = vi.fn(async (): Promise<AnswerOutcome> => "sent");
      const unregister = registerPromptAnswer("s1", answer);
      try {
        const { rerender } = render(pane());
        vi.advanceTimersByTime(500);
        yes().focus();
        fireEvent.click(yes());
        rerender(pane("prompt-2"));
        expect(yes()).not.toHaveFocus();
        vi.advanceTimersByTime(499);
        fireEvent.click(yes());
        expect(answer.mock.calls).toEqual([["prompt-1", "1\r"]]);
        vi.advanceTimersByTime(1);
        fireEvent.click(screen.getByRole("button", { name: /2\. No/ }));
        expect(answer).toHaveBeenLastCalledWith("prompt-2", "2\r");
      } finally {
        unregister();
      }
    });

    it("answer once for a held Enter", () => {
      render(pane());
      yes().focus();
      expect(fireEvent.keyDown(yes(), { key: "Enter" })).toBe(true);
      expect(fireEvent.keyDown(yes(), { key: "Enter", repeat: true })).toBe(false);
      const unmarked = { key: "Enter", code: "Enter" };
      expect(fireEvent.keyDown(yes(), { ...unmarked, shiftKey: true })).toBe(true);
      expect(fireEvent.keyDown(yes(), unmarked)).toBe(false);
      fireEvent.keyUp(yes(), unmarked);
      expect(fireEvent.keyDown(yes(), { key: "Tab", repeat: true })).toBe(true);
    });

    it("say so when the prompt changed before the answer arrived", async () => {
      const unregister = registerPromptAnswer("s1", async () => "changed");
      try {
        render(pane());
        vi.advanceTimersByTime(500);
        fireEvent.click(yes());
        await waitFor(() => expect(mockToast.warning).toHaveBeenCalledWith("The prompt changed", expect.anything()));
      } finally {
        unregister();
      }
    });
  });

  it("offers no answer, by button or shortcut, for a prompt that was not fully read", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const answer = vi.fn(async (): Promise<AnswerOutcome> => "sent");
    const unregister = registerPromptAnswer("s1", answer);
    try {
      render(
        <SessionPane
          {...baseProps}
          isActive
          session={makeSession({ status: "blocked", attention: { ...attention, complete: false } })}
        />,
      );
      expect(screen.getByText(/did not read all of this prompt/)).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: "Permission choices" })).not.toBeInTheDocument();
      vi.advanceTimersByTime(500);
      screen.getByRole("button", { name: "Focus terminal" }).focus();
      await userEvent.keyboard("{Alt>}1{/Alt}");
      expect(answer).not.toHaveBeenCalled();
    } finally {
      unregister();
      vi.useRealTimers();
    }
  });

  it("scrolls to the unread end of a long command instead of answering", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const answer = vi.fn(async (): Promise<AnswerOutcome> => "sent");
    const unregister = registerPromptAnswer("s1", answer);
    try {
      render(<SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />);
      const text = screen.getByText("ls -la");
      const box = text.parentElement!;
      text.getBoundingClientRect = () => ({ top: 0, bottom: 300 }) as DOMRect;
      box.getBoundingClientRect = () => ({ top: 0, bottom: 96, height: 96 }) as DOMRect;
      box.scrollBy = vi.fn() as typeof box.scrollBy;

      vi.advanceTimersByTime(500);
      fireEvent.click(screen.getByRole("button", { name: /1\. Yes/ }));
      expect(box.scrollBy).toHaveBeenCalled();
      expect(answer).not.toHaveBeenCalled();
    } finally {
      unregister();
      vi.useRealTimers();
    }
  });

  it("hides the prompt of a pane that has not read its screen again", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "blocked", attention: { ...attention, stale: true } })} />);
    expect(screen.queryByRole("region", { name: "Needs you" })).not.toBeInTheDocument();
  });

  it("picks an option with Alt+1…3 in the active pane only", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const answer = vi.fn(async (): Promise<AnswerOutcome> => "sent");
    const unregister = registerPromptAnswer("s1", answer);
    try {
      const { rerender } = render(
        <SessionPane {...baseProps} session={makeSession({ status: "blocked", attention })} />,
      );
      await userEvent.keyboard("{Alt>}1{/Alt}");
      expect(answer).not.toHaveBeenCalled();

      rerender(
        <SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention })} />,
      );
      vi.advanceTimersByTime(500);
      screen.getByRole("button", { name: "Focus terminal" }).focus();
      await userEvent.keyboard("{Alt>}2{/Alt}");
      expect(answer).toHaveBeenCalledWith("prompt-1", "2\r");
    } finally {
      unregister();
      vi.useRealTimers();
    }
  });

  describe("Alt+1…3 with the terminal focused", () => {
    const answer = vi.fn(async (): Promise<AnswerOutcome> => "sent");
    let unregister: () => void;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["performance"] });
      answer.mockClear();
      unregister = registerPromptAnswer("s1", answer);
    });
    afterEach(() => {
      unregister();
      vi.useRealTimers();
    });

    const pressInTerminal = (init: KeyboardEventInit = {}) =>
      vi.mocked(Terminal).mock.lastCall![0].onShortcut!(
        new KeyboardEvent("keydown", { altKey: true, code: "Digit2", key: "2", ...init }),
      );

    it("answers the prompt and claims the key", () => {
      render(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention })} />);
      vi.advanceTimersByTime(500);
      expect(pressInTerminal()).toBe(true);
      expect(answer.mock.calls).toEqual([["prompt-1", "2\r"]]);
    });

    it("claims but ignores the keys until a prompt has been up for 500 ms", async () => {
      const { rerender } = render(
        <SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention })} />,
      );
      expect(pressInTerminal()).toBe(true);
      vi.advanceTimersByTime(499);
      expect(pressInTerminal()).toBe(true);
      expect(answer).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      await act(async () => void pressInTerminal());
      expect(answer.mock.calls).toEqual([["prompt-1", "2\r"]]);

      const next = { ...attention, id: "prompt-2" };
      rerender(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention: next })} />);
      expect(pressInTerminal()).toBe(true);
      expect(answer).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(400);
      rerender(
        <SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention: { ...next } })} />,
      );
      vi.advanceTimersByTime(100);
      await act(async () => void pressInTerminal());
      expect(answer).toHaveBeenLastCalledWith("prompt-2", "2\r");
    });

    it.each([
      ["a review or a page covers the panes", { covered: true }],
      ["the pane is out of view", { visible: false }],
    ])("waits 500 ms again after %s", async (_when, away) => {
      const session = makeSession({ status: "blocked", attention });
      const { rerender } = render(<SessionPane {...baseProps} {...away} isActive session={session} />);
      vi.advanceTimersByTime(5000);
      rerender(<SessionPane {...baseProps} isActive session={session} />);
      vi.advanceTimersByTime(499);
      pressInTerminal();
      fireEvent.click(screen.getByRole("button", { name: /1\. Yes/ }));
      expect(answer).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      await act(async () => void pressInTerminal());
      expect(answer.mock.calls).toEqual([["prompt-1", "2\r"]]);
    });

    it("leaves a held key to the program until a prompt shows", () => {
      const { rerender } = render(<SessionPane {...baseProps} isActive session={makeSession({ status: "working" })} />);
      expect(pressInTerminal()).toBe(false);
      expect(pressInTerminal({ repeat: true })).toBe(false);
      rerender(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention })} />);
      expect(pressInTerminal({ repeat: true })).toBe(true);
      expect(answer).not.toHaveBeenCalled();
    });

    it("leaves the key to the program only when no prompt is showing", () => {
      const { rerender } = render(
        <SessionPane {...baseProps} isActive session={makeSession({ status: "working", attention })} />,
      );
      expect(pressInTerminal()).toBe(false);
      rerender(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention })} />);
      vi.advanceTimersByTime(500);
      expect(pressInTerminal({ code: "Digit3", key: "3" })).toBe(true);
      expect(answer).not.toHaveBeenCalled();
    });

    it("never answers a prompt that was not fully read", () => {
      const partial = { ...attention, complete: false };
      render(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention: partial })} />);
      vi.advanceTimersByTime(500);
      expect(pressInTerminal()).toBe(true);
      expect(answer).not.toHaveBeenCalled();
    });

    it("claims a held key's repeats without answering again", () => {
      render(<SessionPane {...baseProps} isActive session={makeSession({ status: "blocked", attention })} />);
      vi.advanceTimersByTime(500);
      expect(pressInTerminal({ repeat: true })).toBe(true);
      expect(answer).not.toHaveBeenCalled();
    });

    it("does not answer when Ctrl is released from a held Ctrl+Alt+2", () => {
      const props = { ...baseProps, isActive: true, session: makeSession({ status: "blocked" as const, attention }) };
      render(<SessionPane {...props} />);
      vi.advanceTimersByTime(500);
      const digit = { code: "Digit2", key: "2", altKey: true };
      const wrapper = document.querySelector<HTMLElement>("[data-pane-focus-wrapper]")!;
      wrapper.focus();
      fireEvent.keyDown(wrapper, { ...digit, ctrlKey: true });
      fireEvent.keyUp(wrapper, { key: "Control", code: "ControlLeft", altKey: true });
      expect(fireEvent.keyDown(wrapper, digit)).toBe(false);
      expect(answer).not.toHaveBeenCalled();
      fireEvent.keyUp(wrapper, digit);
      fireEvent.keyDown(wrapper, digit);
      fireEvent.keyUp(wrapper, digit);
      expect(answer).toHaveBeenCalledOnce();
    });

    it("lets an app shortcut remapped onto the same keys win", () => {
      render(
        <SessionPane
          {...baseProps}
          onShortcut={() => true}
          isActive
          session={makeSession({ status: "blocked", attention })}
        />,
      );
      vi.advanceTimersByTime(500);
      expect(pressInTerminal()).toBe(true);
      expect(answer).not.toHaveBeenCalled();
    });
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

  it("outlines the pane with a dashed accent (not a status colour) when it is the hovered attach target", () => {
    mockAttachHoverPtyId.current = baseProps.ptyId;
    const { container } = render(<SessionPane {...baseProps} session={makeSession()} />);
    const pane = container.querySelector('[data-attach-hover-target="true"]') as HTMLElement;
    expect(pane).not.toBeNull();
    expect(pane.style.outline).toContain("dashed");
    expect(pane.style.boxShadow).not.toContain("signal-amber");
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
    const pane = container.querySelector('[data-status-ring="blocked"]') as HTMLElement;
    expect(pane).not.toBeNull();
    expect(pane.style.boxShadow).toContain("signal-amber");
    expect(pane.style.outline).toContain("dashed");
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
    fireEvent.click(screen.getByRole("menuitem", { name: /reset session/i }));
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
    expect(screen.queryByRole("menuitem", { name: /split down/i })).not.toBeInTheDocument();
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
    fireEvent.click(screen.getByRole("menuitem", { name: /reset session/i }));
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

describe("SessionPane title", () => {
  it("is cut with an ellipsis and shown whole in its tooltip", async () => {
    render(<SessionPane {...baseProps} session={makeSession({ name: "A title too long for its pane" })} />);
    const title = screen.getByText("A title too long for its pane");
    expect(title).toHaveClass("truncate");
    fireEvent.focus(title.closest("button")!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("A title too long for its pane");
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

  it("gives the rename input a flexible, bounded width instead of a fixed narrow one", () => {
    render(<SessionPane {...baseProps} session={makeSession({ name: "CUSTOM" })} />);
    fireEvent.doubleClick(screen.getByText("CUSTOM"));
    const input = screen.getByLabelText("Session name");
    expect(input).toHaveClass("flex-1", "min-w-16", "max-w-64");
    expect(input).not.toHaveClass("w-16");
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
  it.each(["working", "blocked", "done", "exited", "idle"] as const)(
    "shows the %s dot without a duplicate status word in the header",
    (status) => {
      render(<SessionPane {...baseProps} session={makeSession({ status })} />);
      const name = status === "blocked" ? "Needs you" : status;
      expect(screen.getByRole("img", { name })).toBeInTheDocument();
      expect(screen.queryByText(name)).not.toBeInTheDocument();
    },
  );

  it("passes the exit code to the dot so a clean exit renders neutrally", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "exited", exitCode: 0 })} />);
    expect(screen.getByRole("img", { name: "exited" }).dataset.cleanExit).toBe("true");
  });
});

describe("SessionPane exited bar", () => {
  it("shows the exit code with Restart and Close once the process exited", () => {
    const onReset = vi.fn();
    const onClose = vi.fn();
    render(
      <SessionPane {...baseProps} onReset={onReset} onClose={onClose} session={makeSession({ status: "exited", exitCode: 1 })} />,
    );
    expect(screen.getByText("Process exited (code 1)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("is hidden while the process is running", () => {
    render(<SessionPane {...baseProps} session={makeSession({ status: "working" })} />);
    expect(screen.queryByText(/Process exited/)).not.toBeInTheDocument();
  });

  it("is hidden for a file pane", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "file", status: "exited" })} />);
    expect(screen.queryByText(/Process exited/)).not.toBeInTheDocument();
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
    expect(screen.queryByRole("menuitem", { name: /reset session/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /export transcript/i })).not.toBeInTheDocument();
  });

  it("still shows Reset and Export buttons for non-file kinds", () => {
    render(<SessionPane {...baseProps} session={makeSession({ kind: "agent" })} />);
    openOverflow();
    expect(screen.getByRole("menuitem", { name: /reset session/i })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /export transcript/i })).toBeInTheDocument();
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

describe("SessionPane overflow menu", () => {
  it("exposes the overflow actions as a menu of menuitems", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Reset session",
      "Export transcript",
      "Flag for follow-up",
      "Mute notifications",
      "Add handoff note",
    ]);
  });

  it("moves focus between items with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<SessionPane {...baseProps} session={makeSession()} />);
    screen.getByRole("button", { name: "More actions" }).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("menuitem", { name: "Reset session" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Export transcript" })).toHaveFocus();
    await user.keyboard("{End}");
    expect(screen.getByRole("menuitem", { name: "Add handoff note" })).toHaveFocus();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const trigger = screen.getByRole("button", { name: "More actions" });
    trigger.focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});

describe("SessionPane overflow menu focus handling", () => {
  it("does not pop the More actions tooltip when focus returns after Escape", async () => {
    const user = userEvent.setup();
    render(<SessionPane {...baseProps} session={makeSession()} />);
    screen.getByRole("button", { name: "More actions" }).focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("leaves focus alone when the menu is dismissed by a right-click outside", async () => {
    const user = userEvent.setup();
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const trigger = screen.getByRole("button", { name: "More actions" });
    trigger.focus();
    await user.keyboard("{Enter}");
    // The modal menu sets pointer-events: none on the body, which user-event
    // refuses to click through; a real right-click still reaches Radix.
    fireEvent.pointerDown(document.body, { button: 2 });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(trigger).not.toHaveFocus();
  });

  it("exports the transcript through a save dialog", async () => {
    const user = userEvent.setup();
    mockExportBuffer.mockReturnValueOnce("log line");
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    await user.click(screen.getByRole("menuitem", { name: "Export transcript" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "_01_transcript.txt" })));
  });

  async function openNoteFromMenu() {
    const user = userEvent.setup();
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    await user.click(screen.getByRole("menuitem", { name: "Add handoff note" }));
    return user;
  }

  it("keeps the note editor open after choosing it from the menu, with the menu closed", async () => {
    await openNoteFromMenu();
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(screen.getByRole("textbox", { name: /handoff note/i })).toBeInTheDocument();
  });

  it("returns focus to More actions after saving the note", async () => {
    const user = await openNoteFromMenu();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.queryByRole("textbox", { name: /handoff note/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  it("returns focus to More actions after dismissing the note with Escape", async () => {
    const user = await openNoteFromMenu();
    screen.getByRole("textbox", { name: /handoff note/i }).focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: /handoff note/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toHaveFocus();
  });

  it("leaves focus alone when the note is dismissed by clicking outside", async () => {
    const user = await openNoteFromMenu();
    await user.click(document.body);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: /handoff note/i })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "More actions" })).not.toHaveFocus();
  });
});

describe("SessionPane flag button", () => {
  it("renders a flag row in the overflow menu", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    expect(screen.getByRole("menuitem", { name: /flag for follow-up/i })).toBeInTheDocument();
  });

  it("calls onFlag(true) when session is not flagged and the row is clicked", () => {
    const onFlag = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ flagged: false })} onFlag={onFlag} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: /flag for follow-up/i }));
    expect(onFlag).toHaveBeenCalledWith(true);
  });

  it("calls onFlag(false) when session is flagged and the row is clicked", () => {
    const onFlag = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ flagged: true })} onFlag={onFlag} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: /clear follow-up flag/i }));
    expect(onFlag).toHaveBeenCalledWith(false);
  });

  it("shows the filled-bookmark label when session is flagged", () => {
    render(<SessionPane {...baseProps} session={makeSession({ flagged: true })} />);
    openOverflow();
    expect(screen.getByRole("menuitem", { name: /clear follow-up flag/i })).toBeInTheDocument();
  });
});

describe("SessionPane handoff note editor", () => {
  it("shows 'Add handoff note' in the overflow menu when no note is set", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    openOverflow();
    expect(screen.getByRole("menuitem", { name: "Add handoff note" })).toBeInTheDocument();
  });

  it("shows 'Edit handoff note' with the active color when a note is set", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    openOverflow();
    expect(screen.getByRole("menuitem", { name: "Edit handoff note" })).toHaveClass("text-sky");
  });

  it("pre-fills the popover textarea with the existing note when opened", () => {
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "check the flaky test" })} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit handoff note" }));
    expect(screen.getByRole("textbox", { name: /handoff note/i })).toHaveValue("check the flaky test");
  });

  it("calls onSetHandoffNote with the edited text when Save is clicked", () => {
    const onSetHandoffNote = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession()} onSetHandoffNote={onSetHandoffNote} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Add handoff note" }));
    fireEvent.change(screen.getByLabelText(/handoff note/i), { target: { value: "watch the deploy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSetHandoffNote).toHaveBeenCalledWith("watch the deploy");
  });

  it("calls onSetHandoffNote with an empty string when the note is cleared and saved", () => {
    const onSetHandoffNote = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ handoffNote: "old note" })} onSetHandoffNote={onSetHandoffNote} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit handoff note" }));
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
    expect(screen.getByRole("menuitem", { name: /^Mute notifications$/ })).toBeInTheDocument();
  });

  it("calls onMute(true) when session is not muted and the row is clicked", () => {
    const onMute = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ muted: false })} onMute={onMute} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Mute notifications$/ }));
    expect(onMute).toHaveBeenCalledWith(true);
  });

  it("calls onMute(false) when session is muted and the row is clicked", () => {
    const onMute = vi.fn();
    render(<SessionPane {...baseProps} session={makeSession({ muted: true })} onMute={onMute} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Unmute notifications$/ }));
    expect(onMute).toHaveBeenCalledWith(false);
  });

  it("shows the Unmute notifications row for a muted session", () => {
    render(<SessionPane {...baseProps} session={makeSession({ muted: true })} />);
    openOverflow();
    expect(screen.getByRole("menuitem", { name: /^Unmute notifications$/ })).toBeInTheDocument();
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

describe("SessionPane narrow header", () => {
  beforeEach(() => { headerWidth.current = 180; });
  afterEach(() => { headerWidth.current = 600; });

  it("moves split and fullscreen from the header into the menu", () => {
    const onSplit = vi.fn();
    const onToggleFullscreen = vi.fn();
    render(<SessionPane {...baseProps} onSplit={onSplit} onToggleFullscreen={onToggleFullscreen} session={makeSession()} />);
    for (const name of ["Split right", "Split down", "Fullscreen"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Split right" }));
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Split down" }));
    expect(onSplit.mock.calls).toEqual([["horizontal"], ["vertical"]]);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Fullscreen" }));
    expect(onToggleFullscreen).toHaveBeenCalledOnce();
  });

  it("skips the missing buttons with the arrow keys", () => {
    render(<SessionPane {...baseProps} session={makeSession()} />);
    const grip = screen.getByRole("button", { name: "Drag to reorder pane" });
    const close = screen.getByRole("button", { name: "Close session" });
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "ArrowLeft" });
    expect(grip).toHaveFocus();
  });

  it("keeps a tab stop when the button that held it leaves the header", () => {
    headerWidth.current = 600;
    const { rerender } = render(<SessionPane {...baseProps} session={makeSession()} />);
    fireEvent.focus(screen.getByRole("button", { name: "Fullscreen" }));
    headerWidth.current = 180;
    rerender(<SessionPane {...baseProps} session={makeSession({ name: "resized" })} />);
    expect(screen.getByRole("button", { name: "Drag to reorder pane" })).toHaveAttribute("tabIndex", "0");
  });

  describe("when it becomes narrow", () => {
    const pane = (name: string) => (
      <>
        <input aria-label="Elsewhere" />
        <SessionPane {...baseProps} session={makeSession({ name })} />
      </>
    );
    function narrowWithFocusOn(...controls: (() => HTMLElement)[]) {
      headerWidth.current = 600;
      const { rerender } = render(pane("before"));
      for (const control of controls) act(() => control().focus());
      headerWidth.current = 180;
      rerender(pane("after"));
    }
    const button = (name: string) => () => screen.getByRole("button", { name });
    const elsewhere = () => screen.getByRole("textbox", { name: "Elsewhere" });

    it.each(["Split right", "Split down", "Fullscreen"])("moves the focus from %s to More actions, without its tooltip", (name) => {
      narrowWithFocusOn(button(name));
      expect(button("More actions")()).toHaveFocus();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("leaves the focus where it is when no button takes it away", () => {
      narrowWithFocusOn(button("Close session"));
      expect(button("Close session")()).toHaveFocus();
    });

    it("does not take the focus back from elsewhere", () => {
      narrowWithFocusOn(button("Split right"), elsewhere);
      expect(elsewhere()).toHaveFocus();
    });
  });

  it("gives the rename field the room of the buttons", () => {
    render(<SessionPane {...baseProps} session={makeSession({ name: "CUSTOM" })} />);
    fireEvent.doubleClick(screen.getByText("CUSTOM"));
    expect(screen.getByRole("button", { name: "Close session" }).parentElement).toHaveClass("hidden");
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

describe("SessionPane terminal-only", () => {
  it("renders the Terminal with no mode tabs for a local Claude agent pane", () => {
    vi.mocked(Terminal).mockClear();
    render(<SessionPane {...baseProps} agentId="claude" session={makeSession({ kind: "agent" })} />);
    expect(Terminal).toHaveBeenCalled();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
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

describe("SessionPane session stats (#529)", () => {
  afterEach(() => {
    useSessionStats.setState({ byId: {} });
    mockStatsRefresh.mockClear();
    vi.mocked(SessionStatsChip).mockClear();
  });

  const stats: SessionStats = {
    startedAt: null,
    lastPromptAt: null,
    lastTurnDurationMs: null,
    lastTurnEndedAt: null,
    latestModel: "claude-sonnet-5",
    latestContextTokens: 20_000,
    days: [],
  };

  it("refreshes a local Claude pane's stats with its id and status", () => {
    render(<SessionPane {...baseProps} session={makeSession({ claudeSessionId: "cs-1", status: "done" })} />);
    expect(mockStatsRefresh).toHaveBeenLastCalledWith("cs-1", undefined, "done", undefined);
  });

  it("refreshes a remote pane's stats through its host", () => {
    render(<SessionPane {...baseProps} remoteHost="box" session={makeSession({ claudeSessionId: "cs-1" })} />);
    expect(mockStatsRefresh).toHaveBeenLastCalledWith("cs-1", "box", "working", undefined);
  });

  it("does not refresh while its workspace is only kept alive", () => {
    const session = makeSession({ claudeSessionId: "cs-1" });
    const { rerender } = render(<SessionPane {...baseProps} visible={false} session={session} />);
    rerender(<SessionPane {...baseProps} visible={false} inActiveWorkspace={false} session={session} />);
    expect(mockStatsRefresh).toHaveBeenLastCalledWith(undefined, undefined, "working", undefined);
  });

  describe("overlays of a pane whose workspace is left", () => {
    const anyOverlay = () => document.querySelector("[role=alertdialog], [role=menu], [role=dialog]");
    const leave = (view: ReturnType<typeof render>, session: Session) => {
      view.rerender(<SessionPane {...baseProps} visible={false} inActiveWorkspace={false} session={session} />);
      const whileAway = anyOverlay();
      view.rerender(<SessionPane {...baseProps} session={session} />);
      return whileAway;
    };
    const openers: [string, () => Promise<unknown>][] = [
      ["reset question", async () => { openOverflow(); fireEvent.click(await screen.findByRole("menuitem", { name: "Reset session" })); await screen.findByRole("alertdialog"); }],
      ["close question", async () => { fireEvent.click(screen.getByRole("button", { name: "Close session" })); await screen.findByRole("alertdialog"); }],
      ["menu", async () => { openOverflow(); await screen.findByRole("menu"); }],
      ["handoff note", async () => { openOverflow(); fireEvent.click(await screen.findByRole("menuitem", { name: "Add handoff note" })); await screen.findByRole("textbox", { name: "Handoff note" }); }],
    ];

    it.each(openers)("closes the %s and does nothing", async (_name, openOverlay) => {
      baseProps.onReset.mockClear();
      baseProps.onClose.mockClear();
      const session = makeSession();
      const view = render(<SessionPane {...baseProps} session={session} />);
      await openOverlay();
      expect(anyOverlay()).not.toBeNull();
      expect(leave(view, session)).toBeNull();
      await act(async () => {});
      expect(anyOverlay()).toBeNull();
      expect(baseProps.onReset).not.toHaveBeenCalled();
      expect(baseProps.onClose).not.toHaveBeenCalled();
    });
  });

  it("does not refresh for a non-Claude agent", () => {
    render(<SessionPane {...baseProps} agentId="pi" session={makeSession({ claudeSessionId: "cs-1" })} />);
    expect(mockStatsRefresh).toHaveBeenLastCalledWith(undefined, undefined, "working", undefined);
  });

  it.each([
    ["working", true],
    ["done", false],
  ] as const)("renders the chip for a %s pane with working=%s, hidden at narrow widths", (status, working) => {
    useSessionStats.setState({ byId: { "cs-1": stats } });
    render(<SessionPane {...baseProps} session={makeSession({ claudeSessionId: "cs-1", status })} />);
    expect(vi.mocked(SessionStatsChip).mock.lastCall?.[0]).toEqual({
      stats,
      working,
      className: "hidden @md:inline-flex",
    });
  });

  it("renders no chip before the transcript exists", () => {
    useSessionStats.setState({ byId: { "cs-1": null } });
    render(<SessionPane {...baseProps} session={makeSession({ claudeSessionId: "cs-1" })} />);
    expect(SessionStatsChip).not.toHaveBeenCalled();
  });
});

describe("a chat session", () => {
  it("shows the chat in place of the terminal, and can open the terminal UI", () => {
    const onRelaunch = vi.fn();
    vi.mocked(Terminal).mockClear();
    render(<SessionPane {...baseProps} session={makeSession({ status: "exited", launchOptions: { chat: true } })} onRelaunch={onRelaunch} />);
    expect(screen.getByText("chat view")).toBeInTheDocument();
    expect(Terminal).not.toHaveBeenCalled();
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open in terminal" }));
    expect(onRelaunch).toHaveBeenCalledWith(false);
  });

  it("opens a Claude terminal as a chat, after a question while it works", async () => {
    const onRelaunch = vi.fn();
    useSettings.setState({ chatSessions: true });
    const terminal = makeSession({ status: "working", claudeSessionId: "c-1" });
    const { rerender } = render(<SessionPane {...baseProps} session={terminal} onRelaunch={onRelaunch} />);
    openOverflow();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open as chat" }));
    expect(onRelaunch).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: "Open as chat" }));
    await waitFor(() => expect(onRelaunch).toHaveBeenCalledWith(true));
    act(() => useSettings.setState({ chatSessions: false }));
    rerender(<SessionPane {...baseProps} session={terminal} onRelaunch={onRelaunch} />);
    openOverflow();
    expect(screen.queryByRole("menuitem", { name: "Open as chat" })).not.toBeInTheDocument();
  });
});
