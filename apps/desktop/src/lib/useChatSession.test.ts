import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockTransport = vi.hoisted(() => ({
  start: vi.fn(),
  kill: vi.fn(),
  onEvent: vi.fn((_h: (id: string, event: unknown) => void) => vi.fn()),
  onStderr: vi.fn((_h: (id: string, line: string) => void) => vi.fn()),
  onExit: vi.fn((_h: (id: string, code: number | null) => void) => vi.fn()),
  readTranscript: vi.fn(),
}));
vi.mock("./ChatSessionManager", () => ({ default: mockTransport }));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

const { useChatSession } = await import("./useChatSession");
const { useChatMessages } = await import("@/store/chatMessages");

beforeEach(() => {
  mockTransport.start.mockReset().mockResolvedValue(undefined);
  mockTransport.kill.mockReset();
  mockTransport.readTranscript.mockReset().mockResolvedValue([]);
  // Hydrated by default — useAppBootstrap loads this store on startup, and
  // backfill deliberately waits for it (see the un-hydrated test below).
  useChatMessages.setState({ messages: {}, loaded: true });
});

const baseOptions = { agentId: "claude" as const, folder: "/p", claudeSessionId: "abc-123" };

describe("useChatSession", () => {
  it("first send uses --session-id (not --resume) and fires onFirstSubmit once", () => {
    const onFirstSubmit = vi.fn();
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true, onFirstSubmit }));

    act(() => result.current.send("hello"));

    expect(mockTransport.start).toHaveBeenCalledTimes(1);
    const args = mockTransport.start.mock.calls[0][0].args as string[];
    expect(args[3]).toContain("--session-id abc-123");
    expect(args[3]).not.toContain("--resume");
    expect(onFirstSubmit).toHaveBeenCalledTimes(1);
  });

  it("passes debugConsole through to chatTransport.start (undefined when the caller never set it)", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    expect(mockTransport.start.mock.calls[0][0]).toMatchObject({ debugConsole: undefined });
  });

  it("passes debugConsole: true through to chatTransport.start when the caller opts in", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true, debugConsole: true }));
    act(() => result.current.send("hello"));
    expect(mockTransport.start.mock.calls[0][0]).toMatchObject({ debugConsole: true });
  });

  it("second send uses --resume instead of --session-id, and does not fire onFirstSubmit again", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    const onFirstSubmit = vi.fn();
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true, onFirstSubmit }));

    act(() => result.current.send("first"));
    act(() => exitHandler?.("s1", 0));
    act(() => result.current.send("second"));

    expect(mockTransport.start).toHaveBeenCalledTimes(2);
    const secondArgs = mockTransport.start.mock.calls[1][0].args as string[];
    expect(secondArgs[3]).toContain("--resume abc-123");
    expect(secondArgs[3]).not.toContain("--session-id");
    expect(onFirstSubmit).toHaveBeenCalledTimes(1);
  });

  it("starts from --resume immediately when claudeSessionStarted is already true (e.g. terminal launched first)", () => {
    const onFirstSubmit = vi.fn();
    const { result } = renderHook(() =>
      useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true, onFirstSubmit }),
    );

    act(() => result.current.send("hello"));

    const args = mockTransport.start.mock.calls[0][0].args as string[];
    expect(args[3]).toContain("--resume abc-123");
    // Already started (by Terminal) — not THIS pane's first submit, so this
    // hook must not re-fire the persist-side-effect.
    expect(onFirstSubmit).not.toHaveBeenCalled();
  });

  it("records the user's own message locally (claude -p does not echo stdin input back)", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    expect(useChatMessages.getState().messages["s1"]).toEqual([
      expect.objectContaining({ role: "user", kind: "text", text: "hello" }),
    ]);
  });

  it("does nothing when disabled", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: false }));
    act(() => result.current.send("hello"));
    expect(mockTransport.start).not.toHaveBeenCalled();
    expect(useChatMessages.getState().messages["s1"]).toBeUndefined();
  });

  it("does not kill on unmount when no turn is in flight (regression: an unconditional kill left a sticky pending-kill flag that silently rejected the pane's next chat_start)", () => {
    const { unmount } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    unmount();
    expect(mockTransport.kill).not.toHaveBeenCalled();
  });

  it("kills the subprocess on unmount when a turn is in flight", () => {
    const { result, unmount } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    unmount();
    expect(mockTransport.kill).toHaveBeenCalledWith("s1");
  });

  it("resets working (and does not leave awaitingApproval stuck) when a turn in flight is killed by a mode switch, since no chat-exit follows a kill", () => {
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useChatSession("s1", { ...baseOptions, enabled }),
      { initialProps: { enabled: true } },
    );
    act(() => result.current.send("hello"));
    expect(result.current.working).toBe(true);

    // Switching mode (enabled: true -> false) tears this effect down mid-turn.
    act(() => rerender({ enabled: false }));

    expect(mockTransport.kill).toHaveBeenCalledWith("s1");
    expect(result.current.working).toBe(false);
    expect(result.current.awaitingApproval).toBe(false);
  });

  it("stop kills an in-flight turn, resets working, and records a visible 'stopped' marker (chat mode's equivalent of Terminal's Ctrl+C — there's no TTY for a real signal)", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    expect(result.current.working).toBe(true);

    act(() => result.current.stop());

    expect(mockTransport.kill).toHaveBeenCalledWith("s1");
    expect(result.current.working).toBe(false);
    expect(result.current.awaitingApproval).toBe(false);
    expect(useChatMessages.getState().messages["s1"]).toContainEqual(
      expect.objectContaining({ role: "system", kind: "notice", text: "Stopped by user." }),
    );
  });

  it("stop discards any further events for the killed turn — a race with already-buffered stdout must not still record a full answer after stopping (reported live 2026-09-09)", () => {
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    act(() => result.current.stop());

    act(() =>
      eventHandler?.("s1", {
        type: "assistant",
        message: { content: [{ type: "text", text: "a full answer that arrived after stop" }] },
      }),
    );

    const texts = useChatMessages.getState().messages["s1"].map((m) => m.text);
    expect(texts).not.toContain("a full answer that arrived after stop");
  });

  it("a fresh send() after a stop resumes recording events normally", () => {
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    act(() => result.current.stop());
    act(() => result.current.send("hello again"));

    act(() =>
      eventHandler?.("s1", {
        type: "assistant",
        message: { content: [{ type: "text", text: "the next real answer" }] },
      }),
    );

    const texts = useChatMessages.getState().messages["s1"].map((m) => m.text);
    expect(texts).toContain("the next real answer");
  });

  it("stop is a no-op when nothing is in flight", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.stop());
    expect(mockTransport.kill).not.toHaveBeenCalled();
  });

  it("working flips true on send and false again once chat-exit fires", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    expect(result.current.working).toBe(false);
    act(() => result.current.send("hello"));
    expect(result.current.working).toBe(true);
    act(() => exitHandler?.("s1", 0));
    expect(result.current.working).toBe(false);
  });

  it("activeModel is null until the CLI's own 'model' attachment event arrives, then holds the real model id", () => {
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    expect(result.current.activeModel).toBeNull();
    act(() =>
      eventHandler?.("s1", {
        type: "attachment",
        attachment: { type: "model", identity: { modelId: "claude-sonnet-5", marketingName: "Sonnet 5" } },
      }),
    );
    expect(result.current.activeModel).toBe("claude-sonnet-5");
  });

  it("ignores a model attachment event for a different session id", () => {
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() =>
      eventHandler?.("other-session", {
        type: "attachment",
        attachment: { type: "model", identity: { modelId: "claude-opus-5" } },
      }),
    );
    expect(result.current.activeModel).toBeNull();
  });

  it("recovers activeModel from an already-persisted history record on mount, for a resumed conversation whose bootstrap 'model' event already fired before this mount (regression: the model attachment is one-time-per-conversation, not resent per resumed turn, so 'Pane default' never resolved for an ongoing conversation — reported live 2026-09-09)", () => {
    useChatMessages.setState({
      messages: {
        s1: [
          {
            id: "a1",
            role: "system",
            kind: "system",
            raw: { type: "attachment", attachment: { type: "model", identity: { modelId: "claude-opus-5" } } },
            createdAt: 0,
          },
        ],
      },
      loaded: true,
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    expect(result.current.activeModel).toBe("claude-opus-5");
  });

  it("picks up activeModel once transcript backfill writes the historical model event into the store, without a fresh live event", async () => {
    mockTransport.readTranscript.mockResolvedValue([
      { type: "attachment", attachment: { type: "model", identity: { modelId: "claude-haiku-5" } } },
      { type: "assistant", message: { content: [{ type: "text", text: "hi" }] } },
    ]);
    const { result } = renderHook(() =>
      useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }),
    );
    expect(result.current.activeModel).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.activeModel).toBe("claude-haiku-5");
  });

  it("every plain send runs in plan mode (no bypassPermissions) by default", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    const args = mockTransport.start.mock.calls[0][0].args as string[];
    expect(args[3]).toContain("--permission-mode plan");
    expect(args[3]).not.toContain("bypassPermissions");
  });

  it("awaitingApproval becomes true once a turn proposing a tool action completes, and false again the moment the next send goes out", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    expect(result.current.awaitingApproval).toBe(false);
    act(() => result.current.send("hello"));
    expect(result.current.awaitingApproval).toBe(false);
    act(() =>
      eventHandler?.("s1", {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: "toolu_1", name: "Edit", input: {} }] },
      }),
    );
    act(() => exitHandler?.("s1", 0));
    expect(result.current.awaitingApproval).toBe(true);
    act(() => result.current.send("another message"));
    expect(result.current.awaitingApproval).toBe(false);
  });

  it("awaitingApproval stays false when a turn completes with no proposed tool action (a purely conversational reply, e.g. a joke, has nothing to approve — reported live 2026-09-09)", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    act(() => result.current.send("tell me a joke"));
    act(() =>
      eventHandler?.("s1", {
        type: "assistant",
        message: { content: [{ type: "text", text: "Why did the chicken cross the road?" }] },
      }),
    );
    act(() => exitHandler?.("s1", 0));
    expect(result.current.awaitingApproval).toBe(false);
  });

  it("awaitingApproval stays false after an escalated (Approve & run) turn completes, even though it proposes a tool action — it already executed, there's nothing left to approve (regression: the banner kept reappearing after every Approve & run, reported live 2026-09-09)", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    act(() => result.current.approve());
    act(() =>
      eventHandler?.("s1", {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: "toolu_1", name: "Edit", input: {} }] },
      }),
    );
    act(() => exitHandler?.("s1", 0));
    expect(result.current.awaitingApproval).toBe(false);
  });

  it("awaitingApproval stays false when a turn runs under a sticky non-plan permission mode (Accept edits/Bypass permissions from launch.extraArgs), even with a proposed tool action — the turn already executed unconditionally, so 'nothing above has executed' would be false (regression, reported live 2026-09-09: launch.extraArgs's --permission-mode wins over the plan default via last-flag-wins, so every turn executed while the banner still claimed nothing had)", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    let eventHandler: ((id: string, event: unknown) => void) | undefined;
    mockTransport.onEvent.mockImplementation((h) => {
      eventHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() =>
      useChatSession("s1", { ...baseOptions, enabled: true, launch: { extraArgs: "--permission-mode bypassPermissions" } }),
    );

    act(() => result.current.send("do something"));
    act(() =>
      eventHandler?.("s1", {
        type: "assistant",
        message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }] },
      }),
    );
    act(() => exitHandler?.("s1", 0));
    expect(result.current.awaitingApproval).toBe(false);
  });

  it("approve() sends a fixed confirmation message escalated to acceptEdits", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.approve());

    expect(mockTransport.start).toHaveBeenCalledTimes(1);
    const args = mockTransport.start.mock.calls[0][0].args as string[];
    expect(args[3]).toContain("--permission-mode acceptEdits");
    expect(useChatMessages.getState().messages["s1"]).toEqual([
      expect.objectContaining({ role: "user", kind: "text" }),
    ]);
  });

  it("picks up claudeSessionStarted flipping true while mounted (terminal launched the session first)", () => {
    const { result, rerender } = renderHook(
      (props: { started: boolean }) =>
        useChatSession("s1", { ...baseOptions, claudeSessionStarted: props.started, enabled: true }),
      { initialProps: { started: false } },
    );

    rerender({ started: true });
    act(() => result.current.send("hello"));

    const args = mockTransport.start.mock.calls[0][0].args as string[];
    expect(args[3]).toContain("--resume abc-123");
    expect(args[3]).not.toContain("--session-id");
  });

  it("ignores a second send while a turn is still in flight", () => {
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    act(() => result.current.send("first"));
    act(() => result.current.send("second"));

    expect(mockTransport.start).toHaveBeenCalledTimes(1);
    expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);
  });

  describe("non-zero exit", () => {
    const renderWithExit = () => {
      let exitHandler: ((id: string, code: number | null) => void) | undefined;
      mockTransport.onExit.mockImplementation((h) => {
        exitHandler = h;
        return vi.fn();
      });
      const hook = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
      return { ...hook, exit: (code: number | null) => act(() => exitHandler?.("s1", code)) };
    };

    it("does not offer approval when the process failed (no reply was ever produced)", () => {
      const { result, exit } = renderWithExit();
      act(() => result.current.send("hello"));
      exit(1);
      expect(result.current.awaitingApproval).toBe(false);
      expect(result.current.working).toBe(false);
    });

    it("records a visible failure record so the crash is not invisible", () => {
      const { result, exit } = renderWithExit();
      act(() => result.current.send("hello"));
      exit(1);
      const records = useChatMessages.getState().messages["s1"];
      expect(records[0]).toMatchObject({ kind: "notice", text: "claude exited with code 1" });
    });

    it("records nothing extra on a clean exit", () => {
      const { result, exit } = renderWithExit();
      act(() => result.current.send("hello"));
      exit(0);
      expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);
    });

    it("allows another send after a failed turn (the in-flight guard is released)", () => {
      const { result, exit } = renderWithExit();
      act(() => result.current.send("first"));
      exit(1);
      act(() => result.current.send("second"));
      expect(mockTransport.start).toHaveBeenCalledTimes(2);
    });
  });

  it("resets working and records a visible notice when chat_start itself rejects (e.g. a stale sticky pending-kill rejecting the spawn server-side — chat.rs now returns Err for this instead of silently Ok(()), so this .catch() is reachable — regression: without it, the composer stayed stuck on 'Claude is working…' forever)", async () => {
    mockTransport.start.mockReset().mockRejectedValue(new Error("chat_start: rejected by a pending kill"));
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));

    await act(async () => {
      result.current.send("hello");
      await Promise.resolve();
    });

    expect(result.current.working).toBe(false);
    expect(useChatMessages.getState().messages["s1"]).toContainEqual(
      expect.objectContaining({ role: "system", kind: "notice", text: "Failed to start — the reply never began." }),
    );
  });

  it("does not re-open awaitingApproval or record a spurious exit notice when a chat-exit event for a stopped turn arrives after stop() (the exit-race half of the stop guard — stoppedRef now gates onExit too, not just onEvent)", () => {
    let exitHandler: ((id: string, code: number | null) => void) | undefined;
    mockTransport.onExit.mockImplementation((h) => {
      exitHandler = h;
      return vi.fn();
    });
    const { result } = renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
    act(() => result.current.send("hello"));
    act(() => result.current.stop());

    act(() => exitHandler?.("s1", null));

    expect(result.current.awaitingApproval).toBe(false);
    const texts = useChatMessages.getState().messages["s1"].map((m) => m.text);
    expect(texts).not.toContain("claude was terminated");
  });

  describe("transcript backfill", () => {
    it("backfills using claudeSessionId (the transcript file's own name), NOT the pane sessionId — regression: these are different ids, and readTranscript(sessionId) silently never matches any file", async () => {
      mockTransport.readTranscript.mockResolvedValue([
        { type: "assistant", message: { content: [{ type: "text", text: "from terminal" }] } },
      ]);
      // baseOptions.claudeSessionId is "abc-123" — deliberately different from
      // the hook's own "s1" key, so a regression back to passing `sessionId`
      // fails this assertion instead of silently matching by coincidence.
      renderHook(() => useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }));

      expect(mockTransport.readTranscript).toHaveBeenCalledWith("abc-123");
      await act(async () => {
        await Promise.resolve();
      });
      expect(useChatMessages.getState().messages["s1"]).toEqual([
        expect.objectContaining({ role: "assistant", kind: "text", text: "from terminal" }),
      ]);
    });

    it("does not backfill when there is no claudeSessionId at all (nothing to look up)", () => {
      renderHook(() =>
        useChatSession("s1", { agentId: "claude", folder: "/p", claudeSessionStarted: true, enabled: true }),
      );
      expect(mockTransport.readTranscript).not.toHaveBeenCalled();
    });

    it("does not backfill when claudeSessionStarted is not yet true (nothing has launched, no transcript could exist)", () => {
      renderHook(() => useChatSession("s1", { ...baseOptions, enabled: true }));
      expect(mockTransport.readTranscript).not.toHaveBeenCalled();
    });

    it("waits for the store to hydrate before backfilling, then backfills once it has", async () => {
      useChatMessages.setState({ messages: {}, loaded: false });
      mockTransport.readTranscript.mockResolvedValue([
        { type: "assistant", message: { content: [{ type: "text", text: "from terminal" }] } },
      ]);
      const { rerender } = renderHook(() =>
        useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }),
      );
      expect(mockTransport.readTranscript).not.toHaveBeenCalled();

      await act(async () => {
        useChatMessages.setState({ loaded: true });
        rerender();
      });
      expect(mockTransport.readTranscript).toHaveBeenCalledWith("abc-123");
      expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);
    });

    it("stamps backfilled records with a real timestamp, not the transcript line index", async () => {
      mockTransport.readTranscript.mockResolvedValue([
        { type: "assistant", message: { content: [{ type: "text", text: "one" }] } },
        { type: "assistant", message: { content: [{ type: "text", text: "two" }] } },
      ]);
      renderHook(() => useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }));
      await act(async () => {
        await Promise.resolve();
      });
      for (const m of useChatMessages.getState().messages["s1"]) {
        expect(m.createdAt).toBeGreaterThan(1_600_000_000_000);
      }
    });

    it("backfills a multi-line transcript in one batch, newest-first like every other record", async () => {
      mockTransport.readTranscript.mockResolvedValue([
        { type: "assistant", message: { content: [{ type: "text", text: "one" }] } },
        { type: "assistant", message: { content: [{ type: "text", text: "two" }] } },
        { type: "assistant", message: { content: [{ type: "text", text: "three" }] } },
      ]);
      renderHook(() => useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }));
      await act(async () => {
        await Promise.resolve();
      });

      expect(useChatMessages.getState().messages["s1"].map((m) => m.text)).toEqual(["three", "two", "one"]);
    });

    it("does not backfill when the local store already has history for this session (avoids re-fetching on every mode toggle)", () => {
      useChatMessages.setState({
        messages: { s1: [{ id: "x", role: "user", kind: "text", text: "hi", raw: {}, createdAt: 0 }] },
        loaded: true,
      });
      renderHook(() => useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }));
      expect(mockTransport.readTranscript).not.toHaveBeenCalled();
    });

    it("backfills as soon as claudeSessionStarted flips true (e.g. Terminal launches it) while chat is open, without needing a remount (regression: the backfill effect didn't depend on claudeSessionStarted, so a mid-mount flip was missed)", async () => {
      mockTransport.readTranscript.mockResolvedValue([
        { type: "assistant", message: { content: [{ type: "text", text: "from terminal" }] } },
      ]);
      const { rerender } = renderHook(
        ({ claudeSessionStarted }: { claudeSessionStarted: boolean }) =>
          useChatSession("s1", { ...baseOptions, claudeSessionStarted, enabled: true }),
        { initialProps: { claudeSessionStarted: false } },
      );
      expect(mockTransport.readTranscript).not.toHaveBeenCalled();

      rerender({ claudeSessionStarted: true });

      expect(mockTransport.readTranscript).toHaveBeenCalledWith("abc-123");
    });

    it("bails instead of writing backfilled history once a live turn has already recorded messages while the fetch was in flight (regression: recordChatMessages prepends its batch as newest, so writing stale history after a live send would render the whole prior conversation AFTER the message just sent — reported live 2026-09-09)", async () => {
      let resolveTranscript: ((lines: unknown[]) => void) | undefined;
      mockTransport.readTranscript.mockReturnValue(
        new Promise((resolve) => {
          resolveTranscript = resolve;
        }),
      );
      const { result } = renderHook(() =>
        useChatSession("s1", { ...baseOptions, claudeSessionStarted: true, enabled: true }),
      );
      expect(mockTransport.readTranscript).toHaveBeenCalledWith("abc-123");

      // A live send lands while the transcript fetch is still in flight.
      act(() => result.current.send("hello"));
      expect(useChatMessages.getState().messages["s1"]).toHaveLength(1);

      await act(async () => {
        resolveTranscript?.([{ type: "assistant", message: { content: [{ type: "text", text: "old history" }] } }]);
        await Promise.resolve();
      });

      const texts = useChatMessages.getState().messages["s1"].map((m) => m.text);
      expect(texts).not.toContain("old history");
    });
  });
});
