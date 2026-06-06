import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mockTransport = vi.hoisted(() => ({
  start: vi.fn(),
  write: vi.fn(),
  resize: vi.fn(),
  kill: vi.fn(),
  onData: vi.fn(),
  onExit: vi.fn(),
}));
vi.mock("./SessionManager", () => ({ default: mockTransport }));

const mockStreamerInstance = vi.hoisted(() => ({
  start: vi.fn(),
  forward: vi.fn(),
  close: vi.fn(),
  constructedWith: undefined as string | undefined,
}));
vi.mock("./ptyStreaming", () => ({
  PtyStreamer: class {
    start = mockStreamerInstance.start;
    forward = mockStreamerInstance.forward;
    close = mockStreamerInstance.close;
    constructor(id: string) {
      mockStreamerInstance.constructedWith = id;
    }
  },
}));

let capturedDataHandler: ((id: string, data: string) => void) | undefined;
let capturedExitHandler: ((id: string, code: number | null) => void) | undefined;
const mockUnlistenData = vi.fn();
const mockUnlistenExit = vi.fn();

function makeFakeTerm() {
  const onDataCbs: ((data: string) => void)[] = [];
  const onResizeCbs: ((size: { rows: number; cols: number }) => void)[] = [];
  return {
    write: vi.fn(),
    writeln: vi.fn(),
    rows: 24,
    cols: 80,
    onData: vi.fn((cb) => { onDataCbs.push(cb); return { dispose: vi.fn() }; }),
    onResize: vi.fn((cb) => { onResizeCbs.push(cb); return { dispose: vi.fn() }; }),
    _fireData: (d: string) => onDataCbs.forEach((cb) => cb(d)),
    _fireResize: (r: number, c: number) => onResizeCbs.forEach((cb) => cb({ rows: r, cols: c })),
  };
}

describe("usePtySession", () => {
  let usePtySession: typeof import("./usePtySession").usePtySession;

  beforeEach(async () => {
    capturedDataHandler = undefined;
    capturedExitHandler = undefined;
    mockStreamerInstance.constructedWith = undefined;
    mockTransport.onData.mockImplementation((h) => { capturedDataHandler = h; return mockUnlistenData; });
    mockTransport.onExit.mockImplementation((h) => { capturedExitHandler = h; return mockUnlistenExit; });
    mockTransport.start.mockResolvedValue(undefined);
    vi.clearAllMocks();
    mockTransport.onData.mockImplementation((h) => { capturedDataHandler = h; return mockUnlistenData; });
    mockTransport.onExit.mockImplementation((h) => { capturedExitHandler = h; return mockUnlistenExit; });
    mockTransport.start.mockResolvedValue(undefined);
    const mod = await import("./usePtySession");
    usePtySession = mod.usePtySession;
  });

  it("calls tauriTransport.start with correct params", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, {
        command: "pwsh",
        args: ["-NoProfile"],
        cwd: "/home/user",
        env: { FOO: "bar" },
      }),
    );
    await act(async () => {});
    expect(mockTransport.start).toHaveBeenCalledWith({
      id: "s1",
      command: "pwsh",
      args: ["-NoProfile"],
      cwd: "/home/user",
      env: { FOO: "bar" },
      rows: 24,
      cols: 80,
    });
  });

  it("constructs PtyStreamer with a fresh UUID, not the ptyId", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("a3b1c2d4-0000-4000-8000-000000000000:0", ref as any, {
        command: "pwsh",
        args: [],
        workspaceId: "ws-42",
      }),
    );
    await act(async () => {});
    const id = mockStreamerInstance.constructedWith;
    expect(id).not.toBe("a3b1c2d4-0000-4000-8000-000000000000:0");
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("calls streamer.start(workspaceId) when workspaceId is provided", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, {
        command: "pwsh",
        args: [],
        workspaceId: "ws-42",
      }),
    );
    await act(async () => {});
    expect(mockStreamerInstance.start).toHaveBeenCalledWith("ws-42");
  });

  it("does not call streamer.start when workspaceId is absent", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    expect(mockStreamerInstance.start).not.toHaveBeenCalled();
  });

  it("onData handler writes to terminal when id matches sessionId", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "hello"); });
    expect(term.write).toHaveBeenCalledWith("hello");
  });

  it("onData handler calls streamer.forward with matching id", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "chunk"); });
    expect(mockStreamerInstance.forward).toHaveBeenCalledWith("chunk");
  });

  it("onData handler ignores events where id does not match sessionId", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedDataHandler?.("other", "data"); });
    expect(term.write).not.toHaveBeenCalled();
    expect(mockStreamerInstance.forward).not.toHaveBeenCalled();
  });

  it("onExit handler writes exit message to terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.("s1", 1); });
    expect(term.writeln).toHaveBeenCalledWith("\r\n[process exited with code 1]");
  });

  it("onExit handler calls options.onExit with the exit code", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onExit = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [], onExit }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.("s1", 42); });
    expect(onExit).toHaveBeenCalledWith(42);
  });

  it("onExit with null exit code defaults to 0", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onExit = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [], onExit }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.("s1", null); });
    expect(onExit).toHaveBeenCalledWith(0);
    expect(term.writeln).toHaveBeenCalledWith("\r\n[process exited with code 0]");
  });

  it("onExit calls streamer.close with the exitCode", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.("s1", 3); });
    expect(mockStreamerInstance.close).toHaveBeenCalledWith(3);
  });

  it("terminal onData event calls tauriTransport.write", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { term._fireData("typed input"); });
    expect(mockTransport.write).toHaveBeenCalledWith("s1", "typed input");
  });

  it("terminal onResize event calls tauriTransport.resize", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { term._fireResize(30, 100); });
    expect(mockTransport.resize).toHaveBeenCalledWith("s1", 30, 100);
  });

  it("on cleanup: kill, unlistenData, unlistenExit, and streamer.close(null) are called", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    unmount();
    expect(mockTransport.kill).toHaveBeenCalledWith("s1");
    expect(mockUnlistenData).toHaveBeenCalled();
    expect(mockUnlistenExit).toHaveBeenCalled();
    expect(mockStreamerInstance.close).toHaveBeenCalledWith(null);
  });

  it("when tauriTransport.start rejects, calls term.writeln with error message", async () => {
    mockTransport.start.mockRejectedValue(new Error("spawn failed"));
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [] }),
    );
    await act(async () => {});
    expect(term.writeln).toHaveBeenCalledWith(
      "\r\n[failed to start pty: Error: spawn failed]",
    );
  });

  it("emits 'blocked' when PTY data contains a [y/n] prompt", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "Allow bash command? [y/n] "); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
  });

  it("emits 'submitted' when the user presses Enter", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._fireData("\r"); });
    expect(onEvent).toHaveBeenCalledWith("submitted");
  });

  it("emits 'done' after the quiescence window of silence", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "thinking..."); }); // ordinary output arms the timer
    act(() => { vi.advanceTimersByTime(1300); });
    expect(onEvent).toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("a blocked prompt cancels the pending 'done' timer", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "working..."); });
    act(() => { capturedDataHandler?.("s1", "Allow? [y/n]"); });
    act(() => { vi.advanceTimersByTime(1300); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    expect(onEvent).toHaveBeenCalledWith("blocked");
    vi.useRealTimers();
  });

  it("clears the pending 'done' timer on unmount", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "thinking..."); }); // arm the timer
    unmount();
    act(() => { vi.advanceTimersByTime(1300); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("re-enters working with a single 'started' after a settled 'done', no storm", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    // arm + fire the quiescence timer -> done
    act(() => { capturedDataHandler?.("s1", "thinking..."); });
    act(() => { vi.advanceTimersByTime(1300); });
    expect(onEvent).toHaveBeenCalledWith("done");
    onEvent.mockClear();
    // new ordinary output after settled -> exactly one 'started'
    act(() => { capturedDataHandler?.("s1", "more output"); });
    act(() => { capturedDataHandler?.("s1", "even more"); });
    const startedCalls = onEvent.mock.calls.filter((c) => c[0] === "started");
    expect(startedCalls).toHaveLength(1);
    vi.useRealTimers();
  });

  it("classifies an idle prompt bar as 'done' immediately, clearing the timer", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { capturedDataHandler?.("s1", "? for shortcuts"); });
    expect(onEvent).toHaveBeenCalledWith("done");
    onEvent.mockClear();
    act(() => { vi.advanceTimersByTime(1300); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("suppresses 'blocked' within the interaction cooldown after a keystroke", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._fireData("a"); }); // sets lastInteractAt
    act(() => { capturedDataHandler?.("s1", "Allow? [y/n]"); });
    expect(onEvent).not.toHaveBeenCalledWith("blocked");
    vi.useRealTimers();
  });
});
