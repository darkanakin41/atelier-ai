import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Terminal as XTerm } from "@xterm/xterm";

const mockConnect = vi.hoisted(() => vi.fn());
const mockClose = vi.hoisted(() => vi.fn());

vi.mock("./ptyStreaming", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ptyStreaming")>();
  return {
    ...actual,
    PtyWatcher: class {
      connect = mockConnect;
      close = mockClose;
    },
  };
});

const { usePtyWatch } = await import("./usePtyWatch");

function makeFakeTerm(): XTerm {
  return {
    write: vi.fn(),
    writeln: vi.fn(),
  } as unknown as XTerm;
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("usePtyWatch", () => {
  beforeEach(() => {
    mockConnect.mockReset();
    mockClose.mockReset();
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
      onMessage(JSON.stringify({ type: "backlog", events: [{ ts: "2024-01-01T00:00:00.000Z", data: "aGVsbG8=" }] }));
    });

    renderHook(() => usePtyWatch("pane-1", ref as any, { watchSessionId: "sess-1" }));
    await flushMicrotasks();

    expect(mockConnect).toHaveBeenCalledWith("sess-1", expect.any(Function), expect.any(Function));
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
});
