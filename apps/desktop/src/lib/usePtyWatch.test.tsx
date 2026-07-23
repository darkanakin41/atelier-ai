import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Terminal as XTerm } from "@xterm/xterm";

const MACHINE_1 = "660e8400-e29b-41d4-a716-446655440011";

const mockConnect = vi.hoisted(() => vi.fn());
const mockClose = vi.hoisted(() => vi.fn());
const mockSendInput = vi.hoisted(() => vi.fn());

vi.mock("./ptyStreaming", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ptyStreaming")>();
  return {
    ...actual,
    PtyWatcher: class {
      connect = mockConnect;
      close = mockClose;
      sendInput = mockSendInput;
    },
  };
});

const mockMachineState = vi.hoisted(() => ({ machineId: null as string | null }));
vi.mock("@/store/machine", () => ({
  useMachine: { getState: () => mockMachineState },
}));

const { usePtyWatch } = await import("./usePtyWatch");

function makeFakeTerm(): XTerm {
  return {
    write: vi.fn(),
    writeln: vi.fn(),
    onData: vi.fn(() => ({ dispose: vi.fn() })),
  } as unknown as XTerm;
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("usePtyWatch", () => {
  beforeEach(() => {
    mockConnect.mockReset();
    mockClose.mockReset();
    mockSendInput.mockReset();
    mockMachineState.machineId = null;
  });

  it("does nothing when watchSessionId is not provided", async () => {
    const ref = { current: makeFakeTerm() };
    renderHook(() => usePtyWatch("pane-1", ref as any, {}));
    await flushMicrotasks();

    expect(mockConnect).not.toHaveBeenCalled();
  });

  it("connects with the watchSessionId and writes backlog events into the terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "backlog", events: [{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }], isController: false, ownerMachineId: null }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(mockConnect).toHaveBeenCalledWith("sess-1", expect.any(Function), expect.any(Function), undefined);
    // Compare via Array.from — TextEncoder's Uint8Array is a different realm
    // than jsdom's global Uint8Array under vitest, so toHaveBeenCalledWith on
    // the typed arrays directly reports a false mismatch despite identical bytes.
    expect(Array.from((term.write as any).mock.calls[0][0])).toEqual(Array.from(new TextEncoder().encode("hello")));
  });

  it("writes live chunk events into the terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "chunk", ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(Array.from((term.write as any).mock.calls[0][0])).toEqual(Array.from(new TextEncoder().encode("hello")));
  });

  it("prints a line and stops on a closed message", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "closed" }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(term.writeln).toHaveBeenCalledWith("\r\n[session ended]");
  });

  it("writes a failure line when connect rejects", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockRejectedValue(new Error("session gone"));

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(term.writeln).toHaveBeenCalledWith(
      expect.stringContaining("failed to watch session"),
    );
  });

  it("does not write a failure line when connect rejects after unmount", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    let rejectConnect!: (err: unknown) => void;
    mockConnect.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectConnect = reject;
        }),
    );

    const { unmount } = renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    unmount();
    rejectConnect(new Error("session gone"));
    await flushMicrotasks();

    expect(term.writeln).not.toHaveBeenCalledWith(
      expect.stringContaining("failed to watch session"),
    );
  });

  it("closes the watcher on unmount", async () => {
    const ref = { current: makeFakeTerm() };
    mockConnect.mockResolvedValue(undefined);
    const { unmount } = renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    unmount();

    expect(mockClose).toHaveBeenCalled();
  });

  it("writes a disconnect line when the socket closes unexpectedly", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    let triggerClose!: () => void;
    mockConnect.mockImplementation(async (_sessionId: string, _onMessage: (raw: string) => void, onClose: () => void) => {
      triggerClose = onClose;
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    triggerClose();

    expect(term.writeln).toHaveBeenCalledWith("\r\n[watch disconnected]");
  });

  it("does not write a disconnect line when the watcher is closed deliberately on unmount", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    let triggerClose!: () => void;
    mockConnect.mockImplementation(async (_sessionId: string, _onMessage: (raw: string) => void, onClose: () => void) => {
      triggerClose = onClose;
    });

    const { unmount } = renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    unmount();
    triggerClose();

    expect(term.writeln).not.toHaveBeenCalledWith("\r\n[watch disconnected]");
  });

  it("passes this machine's paired id to connect", async () => {
    mockMachineState.machineId = MACHINE_1;
    const ref = { current: makeFakeTerm() };
    mockConnect.mockResolvedValue(undefined);

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(mockConnect).toHaveBeenCalledWith("sess-1", expect.any(Function), expect.any(Function), MACHINE_1);
  });

  it("calls onControlChange with the isController/ownerMachineId learned from the backlog", async () => {
    const ref = { current: makeFakeTerm() };
    const onControlChange = vi.fn();
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "backlog", events: [], isController: true, ownerMachineId: MACHINE_1 }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1", onControlChange }));
    await flushMicrotasks();

    expect(onControlChange).toHaveBeenCalledWith({ isController: true, ownerMachineId: MACHINE_1 });
  });

  it("calls onControlChange again on a controlChanged message", async () => {
    const ref = { current: makeFakeTerm() };
    const onControlChange = vi.fn();
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "backlog", events: [], isController: true, ownerMachineId: MACHINE_1 }));
      onMessage(JSON.stringify({ type: "controlChanged", isController: false, ownerMachineId: null }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1", onControlChange }));
    await flushMicrotasks();

    expect(onControlChange).toHaveBeenLastCalledWith({ isController: false, ownerMachineId: null });
  });

  describe("statusEvent messages", () => {
    it("fires onEvent with the mapped status instead of treating it as a closed session", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onEvent = vi.fn();
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({
          type: "statusEvent", eventId: 1, ts: "2024-01-01T00:00:00.000Z",
          event: "started", toolName: null, toolTarget: null,
        }));
      });

      renderHook(() => usePtyWatch("pane-status-1", ref as any, { watchSessionId: "sess-1", onEvent }));
      await flushMicrotasks();

      expect(onEvent).toHaveBeenCalledWith("started");
      expect(term.writeln).not.toHaveBeenCalledWith("\r\n[session ended]");
    });

    it("correlates a tool statusEvent with the next blocked event, attaching tool detail", async () => {
      const ref = { current: makeFakeTerm() };
      const onEvent = vi.fn();
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({
          type: "statusEvent", eventId: 1, ts: "2024-01-01T00:00:00.000Z",
          event: "tool", toolName: "Edit", toolTarget: "foo.rs",
        }));
        onMessage(JSON.stringify({
          type: "statusEvent", eventId: 2, ts: "2024-01-01T00:00:01.000Z",
          event: "blocked", toolName: null, toolTarget: null,
        }));
      });

      renderHook(() => usePtyWatch("pane-status-2", ref as any, { watchSessionId: "sess-1", onEvent }));
      await flushMicrotasks();

      // "tool" alone never fires onEvent — it's cached until the next "blocked".
      expect(onEvent).toHaveBeenCalledTimes(1);
      expect(onEvent).toHaveBeenCalledWith({ type: "blocked", toolName: "Edit", toolTarget: "foo.rs" });
    });

    it("clears the cached pending tool on unmount so it does not leak into a later mount with the same paneId", async () => {
      const paneId = "pane-status-cleanup";

      const onEventFirst = vi.fn();
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({
          type: "statusEvent", eventId: 1, ts: "2024-01-01T00:00:00.000Z",
          event: "tool", toolName: "Edit", toolTarget: "foo.rs",
        }));
      });
      const first = renderHook(() =>
        usePtyWatch(paneId, { current: makeFakeTerm() } as any, { watchSessionId: "sess-1", onEvent: onEventFirst }),
      );
      await flushMicrotasks();

      // "tool" alone is cached, never fired — the tool detail now sits in the
      // shared pendingToolByPtyId map keyed by this paneId.
      expect(onEventFirst).not.toHaveBeenCalled();

      first.unmount();

      const onEventSecond = vi.fn();
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({
          type: "statusEvent", eventId: 2, ts: "2024-01-01T00:00:01.000Z",
          event: "blocked", toolName: null, toolTarget: null,
        }));
      });
      renderHook(() =>
        usePtyWatch(paneId, { current: makeFakeTerm() } as any, { watchSessionId: "sess-1", onEvent: onEventSecond }),
      );
      await flushMicrotasks();

      // The unmount cleanup ran clearPendingTool(paneId): the stale "Edit"/"foo.rs"
      // detail must not survive into this fresh mount, so "blocked" fires plain.
      expect(onEventSecond).toHaveBeenCalledWith("blocked");
      expect(onEventSecond).not.toHaveBeenCalledWith(expect.objectContaining({ type: "blocked" }));
    });

    it("does not throw when onEvent is not provided", async () => {
      const ref = { current: makeFakeTerm() };
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({
          type: "statusEvent", eventId: 1, ts: "2024-01-01T00:00:00.000Z",
          event: "done", toolName: null, toolTarget: null,
        }));
      });

      renderHook(() => usePtyWatch("pane-status-3", ref as any, { watchSessionId: "sess-1" }));
      await expect(flushMicrotasks()).resolves.toBeUndefined();
    });
  });

  it("writes an inline note on a controlDenied message", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
      onMessage(JSON.stringify({ type: "controlDenied" }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(term.writeln).toHaveBeenCalledWith("\r\n[not in control — input ignored]");
  });

  describe("term.onData wiring", () => {
    it("sends typed input via the watcher when this connection is the controller", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      let onDataHandler: ((data: string) => void) | undefined;
      (term.onData as any).mockImplementation((cb: (data: string) => void) => {
        onDataHandler = cb;
        return { dispose: vi.fn() };
      });
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({ type: "backlog", events: [], isController: true, ownerMachineId: MACHINE_1 }));
      });

      renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
      await flushMicrotasks();

      onDataHandler?.("ls\n");

      expect(mockSendInput).toHaveBeenCalledWith("ls\n");
    });

    it("does not send typed input when this connection is not the controller", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      let onDataHandler: ((data: string) => void) | undefined;
      (term.onData as any).mockImplementation((cb: (data: string) => void) => {
        onDataHandler = cb;
        return { dispose: vi.fn() };
      });
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({ type: "backlog", events: [], isController: false, ownerMachineId: null }));
      });

      renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
      await flushMicrotasks();

      onDataHandler?.("ls\n");

      expect(mockSendInput).not.toHaveBeenCalled();
    });

    it("stops sending typed input after a controlChanged frame revokes control", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      let onDataHandler: ((data: string) => void) | undefined;
      (term.onData as any).mockImplementation((cb: (data: string) => void) => {
        onDataHandler = cb;
        return { dispose: vi.fn() };
      });
      mockConnect.mockImplementation(async (_sessionId: string, onMessage: (raw: string) => void) => {
        onMessage(JSON.stringify({ type: "backlog", events: [], isController: true, ownerMachineId: MACHINE_1 }));
        onMessage(JSON.stringify({ type: "controlChanged", isController: false, ownerMachineId: null }));
      });

      renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
      await flushMicrotasks();

      onDataHandler?.("ls\n");

      expect(mockSendInput).not.toHaveBeenCalled();
    });
  });

  it("disposes the term.onData subscription on unmount", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const dispose = vi.fn();
    (term.onData as any).mockReturnValue({ dispose });
    mockConnect.mockResolvedValue(undefined);

    const { unmount } = renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    unmount();

    expect(dispose).toHaveBeenCalled();
  });
});
