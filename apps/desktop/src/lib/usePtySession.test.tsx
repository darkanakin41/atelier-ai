import { StrictMode } from "react";
import { renderHook, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { answerPrompt, writeUnlessPrompt } from "./terminalBufferRegistry";
import type { SessionAttention } from "./workspaceTypes";
// Real (unmocked) — usePtySession no longer processes the raw hook-driven
// status-event stream itself; it subscribes to this module's already-
// correlated result (see statusEventCorrelation.ts's note on single-owner
// correlation). Tests drive the deterministic hook path the same way the
// app's real single caller (globalStatusListener) does: by calling
// applyStatusEvent directly.
import { applyStatusEvent, __resetPendingStateCache } from "@/lib/statusEventCorrelation";
import { __resetBackgroundShellTracking } from "@/lib/backgroundShellDetector";
import { __resetRemoteBackgroundShellTracking } from "@/lib/remoteBackgroundShellDetector";

const mockTransport = vi.hoisted(() => ({
  start: vi.fn(),
  attach: vi.fn(),
  detach: vi.fn(),
  write: vi.fn(),
  resize: vi.fn(),
  kill: vi.fn(),
  onExit: vi.fn(),
  onCwd: vi.fn(),
  onReady: vi.fn(),
}));
vi.mock("./SessionManager", () => ({ default: mockTransport }));

// Real base64 codec so scrollback tests assert on actual decoded/encoded bytes,
// not a stubbed pass-through.
const b64 = vi.hoisted(() => {
  const toBase64 = (bytes: Uint8Array): string => {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  };
  const fromBase64 = (base64: string): Uint8Array => {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  };
  return { toBase64, fromBase64 };
});

const mockSetDetectedPreviewUrl = vi.hoisted(() => vi.fn());
const mockSetSessionBackgroundActivity = vi.hoisted(() => vi.fn());
const mockSetSessionAttention = vi.hoisted(() => vi.fn());
// Empty by default: no session ever appears "still mounted" in some workspace's
// layout, so cleanup's isPtySessionStillMounted check falls through to kill —
// matching every existing "real close" test unchanged. Tests exercising the
// keep-alive (background-unmount) path populate this per-test.
const mockWorkspacesState = vi.hoisted(() => ({
  layouts: {} as Record<string, { root: unknown }>,
}));
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: {
    getState: () => ({
      setDetectedPreviewUrl: mockSetDetectedPreviewUrl,
      setSessionBackgroundActivity: mockSetSessionBackgroundActivity,
      setSessionAttention: mockSetSessionAttention,
      layouts: mockWorkspacesState.layouts,
    }),
  },
}));


const mockStatus = vi.hoisted(() => ({
  startLocal: vi.fn(),
  stopLocal: vi.fn(),
  startRemote: vi.fn(),
  stopRemote: vi.fn(),
}));
vi.mock("./statusTransport", () => ({
  statusTransport: {
    startLocal: mockStatus.startLocal,
    stopLocal: mockStatus.stopLocal,
    startRemote: mockStatus.startRemote,
    stopRemote: mockStatus.stopRemote,
  },
}));

// Drives the deterministic hook path the same way the app's real single
// caller (globalStatusListener) does — usePtySession only ever sees the
// already-correlated result via subscribePaneStatusEvents.
function dispatchStatusEvent(ptyId: string, event: string) {
  applyStatusEvent(ptyId, event, {}, { emit: () => {} });
}

const mockTitle = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  onTitleCb: undefined as undefined | ((title: string) => void),
  unTitle: vi.fn(),
}));
vi.mock("./sessionTitleTransport", () => ({
  sessionTitleTransport: {
    start: mockTitle.start,
    stop: mockTitle.stop,
    onTitle: (_id: string, cb: (title: string) => void) => {
      mockTitle.onTitleCb = cb;
      return mockTitle.unTitle;
    },
  },
}));

const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
const mockToastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

// remoteBackgroundShellDetector.ts (#447) subscribes via the real
// subscribeById, which calls the real @tauri-apps/api/event listen — mock it
// the same way tauriEventSubscription.test.ts does, so mounting a remote
// session in these tests doesn't hit a real Tauri IPC listen() call.
let capturedRemoteShellHandler: ((e: { payload: { id: string; pids: number[]; rootPid: number } }) => void) | undefined;
const mockRemoteShellUnlisten = vi.fn();
const mockEventListen = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/event", () => ({ listen: mockEventListen }));

let capturedDataHandler: ((bytes: Uint8Array, onParsed?: () => void) => void) | undefined;
let capturedExitHandler: ((id: string, code: number | null) => void) | undefined;
let capturedCwdHandler: ((id: string, cwd: string) => void) | undefined;
let capturedReadyHandler: ((id: string) => void) | undefined;
// The hook addresses the Rust session by the stable ptyId arg itself, but
// tests still resolve the actual id from the `start` call rather than
// hardcoding it, so a mistaken hardcode elsewhere in the hook shows up here.
let capturedStartId: string | undefined;
const mockUnlistenExit = vi.fn();
const mockUnlistenCwd = vi.fn();
const mockUnlistenReady = vi.fn();

// The classifier reads term.buffer (set via _setScreen), so chunk contents don't matter.
const BYTES = new Uint8Array([1]);

function makeFakeTerm() {
  const onDataCbs: ((data: string) => void)[] = [];
  const onResizeCbs: ((size: { rows: number; cols: number }) => void)[] = [];
  let screenLines: string[] = [];
  let wrappedRows: number[] = [];
  // xterm's write() parses on a later tick than the call: the bytes only reach
  // the parser (and its completion callback) after the caller has moved on.
  // That deferral is the whole replay-query leak — an answer to a query in the
  // replayed bytes is emitted *after* the hook returned to its caller — so the
  // fake models it rather than completing write() synchronously. A test can
  // hook the parse window (_onParse, runs before the callback) or hold it open
  // (_holdWrites/_releaseWrites) to observe what the hook does in between.
  let holdParse = false;
  let onParse: (() => void) | undefined;
  const heldParses: (() => void)[] = [];
  const parse = (cb?: () => void) => {
    const hook = onParse;
    onParse = undefined;
    hook?.();
    cb?.();
  };
  const term = {
    write: vi.fn((_bytes: Uint8Array, cb?: () => void) => {
      if (holdParse) heldParses.push(() => parse(cb));
      else Promise.resolve().then(() => parse(cb));
    }),
    writeln: vi.fn(),
    input: vi.fn((data: string) => onDataCbs.forEach((cb) => cb(data))),
    rows: 24,
    cols: 80,
    buffer: {
      active: {
        baseY: 0,
        getLine: (i: number) => ({ translateToString: () => screenLines[i] ?? "", isWrapped: wrappedRows.includes(i) }),
      },
    },
    onData: vi.fn((cb) => { onDataCbs.push(cb); return { dispose: vi.fn() }; }),
    onResize: vi.fn((cb) => { onResizeCbs.push(cb); return { dispose: vi.fn() }; }),
    _fireData: (d: string) => onDataCbs.forEach((cb) => cb(d)),
    _fireResize: (r: number, c: number) => onResizeCbs.forEach((cb) => cb({ rows: r, cols: c })),
    _setScreen: (text: string, wrapped: number[] = []) => { screenLines = text.split("\n"); wrappedRows = wrapped; term.rows = screenLines.length; },
    _onParse: (fn: () => void) => { onParse = fn; },
    _holdWrites: () => { holdParse = true; },
    _releaseWrites: () => { holdParse = false; heldParses.splice(0).forEach((run) => run()); },
  };
  return term;
}

const IDLE_COMPOSER = "● Done.\n────────────────────────────────\n❯ \n────────────────────────────────\n";
const WORKING_CHROME = "● Thinking…\n\nesc to interrupt\n────────────────────────────────\n❯ \n────────────────────────────────\n";
const BLOCKED_FORM = "Apply this change?\n❯ 1. Yes\n  2. No\n────────────────────────────────\nenter to select · esc to cancel · ↑/↓ to navigate";

// Exceeds the producer's 250 ms debounce; advancing past it guarantees a reclassification fires.
const CLASSIFY_DEBOUNCE_MS = 300;

// Exceeds statusDoneDebounce's 500 ms window; a "done" reclassification still
// needs this on top of CLASSIFY_DEBOUNCE_MS before it's actually emitted.
const DONE_DEBOUNCE_MS = 550;

describe("usePtySession", () => {
  let usePtySession: typeof import("./usePtySession").usePtySession;

  beforeEach(async () => {
    capturedDataHandler = undefined;
    capturedExitHandler = undefined;
    capturedCwdHandler = undefined;
    capturedReadyHandler = undefined;
    capturedStartId = undefined;
    capturedRemoteShellHandler = undefined;
    vi.clearAllMocks();
    __resetPendingStateCache();
    __resetBackgroundShellTracking();
    __resetRemoteBackgroundShellTracking();
    mockEventListen.mockReset().mockImplementation((_event: string, cb: typeof capturedRemoteShellHandler) => {
      capturedRemoteShellHandler = cb;
      return Promise.resolve(mockRemoteShellUnlisten);
    });
    mockStatus.startLocal.mockResolvedValue("/cache/status/x.jsonl");
    mockStatus.startRemote.mockResolvedValue(undefined);
    mockTitle.start.mockResolvedValue(undefined);
    mockTitle.onTitleCb = undefined;
    mockInvoke.mockReset().mockImplementation((cmd: string) =>
      cmd === "is_port_listening" ? Promise.resolve(true) : Promise.resolve(undefined),
    );
    mockWorkspacesState.layouts = {};
    mockTransport.attach.mockReset().mockResolvedValue(null);
    mockTransport.detach.mockReset();
    mockTransport.start.mockImplementation((params, onData) => { capturedStartId = params.id; capturedDataHandler = onData; return Promise.resolve(undefined); });
    mockTransport.onExit.mockImplementation((h) => { capturedExitHandler = h; return mockUnlistenExit; });
    mockTransport.onCwd.mockImplementation((h) => { capturedCwdHandler = h; return mockUnlistenCwd; });
    mockTransport.onReady.mockImplementation((h) => { capturedReadyHandler = h; return mockUnlistenReady; });
    const mod = await import("./usePtySession");
    usePtySession = mod.usePtySession;
    mod.__resetStatusIntegrationCache();
  });

  it("calls tauriTransport.start with correct params", async () => {
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true,
        command: "pwsh",
        args: ["-NoProfile"],
        cwd: "/home/user",
        env: { FOO: "bar" },
      }),
    );
    await act(async () => {});
    expect(mockTransport.start).toHaveBeenCalledWith(
      {
        // The stable ptyId IS the Rust session key — a reattach after a
        // background-unmount must address the same id `pty_attach` sees.
        id: "s1",
        command: "pwsh",
        args: ["-NoProfile"],
        cwd: "/home/user",
        env: { FOO: "bar" },
        rows: 24,
        cols: 80,
      },
      expect.any(Function),
    );
    expect(capturedStartId).toBe("s1");
  });

  describe("discover-mode session resume (Pi)", () => {
    it("does not call discover_pi_session on a pane's first-ever launch", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"], cwd: "/home/user",
          agentSessionStarted: false,
        }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalledWith("discover_pi_session", expect.anything());
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"] }),
        expect.any(Function),
      );
    });

    it("appends the discovered session id on a relaunch", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "discover_pi_session" ? Promise.resolve("0190abcd-1234-7abc-8def-1234567890ab") : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("discover_pi_session", { cwd: "/home/user" });
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi --session 0190abcd-1234-7abc-8def-1234567890ab"] }),
        expect.any(Function),
      );
    });

    it("leaves args unchanged when no prior session is discovered", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "discover_pi_session" ? Promise.resolve(null) : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"] }),
        expect.any(Function),
      );
    });

    it("never calls discover_pi_session for a remote (SSH) session, even when otherwise eligible", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "discover_pi_session" ? Promise.resolve("0190abcd-1234-7abc-8def-1234567890ab") : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"], cwd: "/home/user",
          agentSessionStarted: true,
          remoteHost: "example.com",
        }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalledWith("discover_pi_session", expect.anything());
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"] }),
        expect.any(Function),
      );
    });

    it("leaves args unchanged when the discovered id isn't shape-valid (defense-in-depth)", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "discover_pi_session" ? Promise.resolve("; rm -rf ~ ") : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "pi", agentSession: true,
          command: "pwsh", args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; pi"] }),
        expect.any(Function),
      );
    });

    it("never calls discover_pi_session for an agent with no discoverSessionFlag (Claude)", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "claude", agentSession: true,
          command: "pwsh", args: ["-NoLogo", "-NoProfile", "-Command", "<prologue>; claude"], cwd: "/home/user",
          agentSessionStarted: true,
        }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalledWith("discover_pi_session", expect.anything());
    });
  });

  it("writes output bytes from the channel straight to the terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    const bytes = new Uint8Array([0xe2, 0x9d, 0xaf]);
    const onParsed = vi.fn();
    act(() => { capturedDataHandler?.(bytes, onParsed); });
    expect(term.write).toHaveBeenCalledWith(bytes, onParsed);
  });

  it("calls onFirstOutput exactly once, on the first output chunk", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onFirstOutput = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onFirstOutput }),
    );
    await act(async () => {});
    expect(onFirstOutput).not.toHaveBeenCalled();
    act(() => { capturedDataHandler?.(BYTES); });
    act(() => { capturedDataHandler?.(BYTES); });
    expect(onFirstOutput).toHaveBeenCalledTimes(1);
  });

  it("onExit handler writes exit message to terminal", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.(capturedStartId!, 1); });
    expect(term.writeln).toHaveBeenCalledWith("\r\n[process exited with code 1]");
  });

  it("onExit handler calls options.onExit with the exit code", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onExit = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onExit }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.(capturedStartId!, 42); });
    expect(onExit).toHaveBeenCalledWith(42);
  });

  it("onExit with a null exit code reports it as unknown, not as a clean exit", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onExit = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onExit }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.(capturedStartId!, null); });
    expect(onExit).toHaveBeenCalledWith(undefined);
    expect(term.writeln).toHaveBeenCalledWith("\r\n[process exited]");
  });

  it("onExit does not call tauriTransport.kill — Rust self-reaps its map entry before emitting pty-exit", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { capturedExitHandler?.(capturedStartId!, 0); });
    expect(mockTransport.kill).not.toHaveBeenCalled();
  });

  it("onCwd handler calls options.onCwdChange with the reported cwd", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onCwdChange = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onCwdChange }),
    );
    await act(async () => {});
    act(() => { capturedCwdHandler?.(capturedStartId!, "/home/user/other"); });
    expect(onCwdChange).toHaveBeenCalledWith("/home/user/other");
  });

  it("ignores an onCwd event for a different (stale) session id", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onCwdChange = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onCwdChange }),
    );
    await act(async () => {});
    act(() => { capturedCwdHandler?.("some-other-id", "/tmp"); });
    expect(onCwdChange).not.toHaveBeenCalled();
  });

  it("onReady handler calls options.onShellReady", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onShellReady = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onShellReady }),
    );
    await act(async () => {});
    act(() => { capturedReadyHandler?.(capturedStartId!); });
    expect(onShellReady).toHaveBeenCalledTimes(1);
  });

  it("ignores an onReady event for a different (stale) session id", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onShellReady = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onShellReady }),
    );
    await act(async () => {});
    act(() => { capturedReadyHandler?.("some-other-id"); });
    expect(onShellReady).not.toHaveBeenCalled();
  });

  it("unsubscribes onCwd/onReady listeners on cleanup", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    unmount();
    expect(mockUnlistenCwd).toHaveBeenCalled();
    expect(mockUnlistenReady).toHaveBeenCalled();
  });

  it("shows exit events that arrive before start() resolves (e.g. immediate SSH failure)", async () => {
    let resolveStart: (() => void) | undefined;
    mockTransport.start.mockImplementation((params) => {
      capturedStartId = params.id;
      return new Promise<void>((r) => { resolveStart = () => r(undefined); });
    });
    const term = makeFakeTerm();
    const ref = { current: term };
    const onExit = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onExit }),
    );
    await act(async () => {}); // listeners registered, start still pending
    act(() => { capturedExitHandler?.(capturedStartId!, 0); });
    expect(onExit).toHaveBeenCalledWith(0);
    expect(term.writeln).toHaveBeenCalledWith("\r\n[process exited with code 0]");
    resolveStart?.();
  });

  it("ignores exit events addressed to a different pty session id", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onExit = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onExit }),
    );
    await act(async () => {}); // started === true
    act(() => { capturedExitHandler?.("a-different-session-id", 0); });
    expect(onExit).not.toHaveBeenCalled();
    expect(term.writeln).not.toHaveBeenCalled();
  });

  it("does not reach the started path when unmounted while start() is pending", async () => {
    let resolveStart: (() => void) | undefined;
    mockTransport.start.mockImplementation((params) => {
      capturedStartId = params.id;
      return new Promise<void>((r) => { resolveStart = () => r(undefined); });
    });
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {}); // start dispatched, still pending
    unmount();
    await act(async () => { resolveStart?.(); }); // resolves after disposed
    act(() => { term._fireData("x"); term._fireResize(40, 120); });
    expect(mockTransport.write).not.toHaveBeenCalled();
    expect(mockTransport.resize).not.toHaveBeenCalled();
    expect(mockTransport.kill).toHaveBeenCalledWith(capturedStartId);
  });

  it("does not start a pty when the terminal ref is null", async () => {
    const ref = { current: null };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    expect(mockTransport.start).not.toHaveBeenCalled();
  });

  it("does nothing when enabled is false", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], enabled: false }),
    );
    await act(async () => {});
    expect(mockTransport.start).not.toHaveBeenCalled();
  });

  it("terminal onData event calls tauriTransport.write", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { term._fireData("typed input"); });
    expect(mockTransport.write).toHaveBeenCalledWith(capturedStartId, "typed input");
  });

  it("drops pure hover mouse reports instead of forwarding them to the pty", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { term._fireData("\x1b[<35;10;20M"); });
    expect(mockTransport.write).not.toHaveBeenCalled();
  });

  it("still forwards clicks, drags, and wheel scroll mouse reports", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { term._fireData("\x1b[<0;10;20M"); }); // click
    act(() => { term._fireData("\x1b[<32;11;21M"); }); // drag (button held)
    act(() => { term._fireData("\x1b[<64;12;22M"); }); // wheel
    expect(mockTransport.write).toHaveBeenCalledWith(capturedStartId, "\x1b[<0;10;20M");
    expect(mockTransport.write).toHaveBeenCalledWith(capturedStartId, "\x1b[<32;11;21M");
    expect(mockTransport.write).toHaveBeenCalledWith(capturedStartId, "\x1b[<64;12;22M");
  });

  // Regression: a PTY emits a DSR cursor-position query (`\x1b[6n`) on startup and
  // Claude blocks until xterm's reply is forwarded back. xterm replies via onData,
  // which can fire BEFORE pty_start resolves. Input emitted in that window must be
  // buffered and flushed once the session exists — never dropped — or the TUI hangs
  // blank. Here start() is held pending while we fire the reply, then resolved.
  it("buffers terminal input emitted before start() resolves and flushes it after", async () => {
    let resolveStart!: () => void;
    mockTransport.start.mockImplementation((params: { id: string }, onData: unknown) => {
      capturedStartId = params.id;
      capturedDataHandler = onData as typeof capturedDataHandler;
      return new Promise<void>((res) => { resolveStart = () => res(); });
    });

    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});

    // PTY not ready yet: xterm's reply to the startup query must NOT be written.
    act(() => { term._fireData("\x1b[24;1R"); });
    expect(mockTransport.write).not.toHaveBeenCalled();

    // Once start resolves, the queued reply is flushed to the PTY.
    await act(async () => { resolveStart(); });
    expect(mockTransport.write).toHaveBeenCalledWith(capturedStartId, "\x1b[24;1R");
  });

  it("terminal onResize event calls tauriTransport.resize", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    act(() => { term._fireResize(30, 100); });
    expect(mockTransport.resize).toHaveBeenCalledWith(capturedStartId, 30, 100);
  });

  it("on cleanup: kill and unlistenExit are called", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    unmount();
    expect(mockTransport.kill).toHaveBeenCalledWith(capturedStartId);
    expect(mockUnlistenExit).toHaveBeenCalled();
  });

  // Regression: StrictMode runs the effect mount → cleanup → mount with the same
  // ptyId. A microtask yield (`await Promise.resolve()`) at the top of the IIFE
  // lets StrictMode's synchronous cleanup set disposed=true before any process is
  // spawned. The phantom (first) mount therefore exits before calling attach/start;
  // only the live (second) mount actually connects. The phantom mount's cleanup
  // still runs unconditionally (same id, since it's now stable) and may fire a
  // `kill` — but only before anything has been attached/started, so it can never
  // tear down the live session once it exists.
  it("StrictMode double-mount: only the live mount spawns a process, and it is never killed afterward", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(
      () => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      { wrapper: StrictMode },
    );
    await act(async () => {});

    expect(mockTransport.start).toHaveBeenCalledTimes(1);

    const startOrder = mockTransport.start.mock.invocationCallOrder[0];
    const killedAfterStart = mockTransport.kill.mock.invocationCallOrder.some((order) => order > startOrder);
    expect(killedAfterStart).toBe(false);
  });

  describe("attach vs respawn (background pane reattach)", () => {
    it("attaches instead of spawning when a live session already exists for this ptyId", async () => {
      mockTransport.attach.mockResolvedValue(3);
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      expect(mockTransport.attach).toHaveBeenCalledWith("s1", expect.any(Function));
      expect(mockTransport.start).not.toHaveBeenCalled();
    });

    it("flushes buffered input and wires resize immediately on a successful attach", async () => {
      // Attached, but not yet connected: the status-integration round trip is
      // still in flight, so the PTY does not exist yet and input must queue.
      let resolveIntegration!: () => void;
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "ensure_status_integration"
          ? new Promise<void>((res) => { resolveIntegration = res; })
          : Promise.resolve(undefined),
      );
      mockTransport.attach.mockResolvedValue(7);
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      act(() => { term._fireData("buffered"); });
      expect(mockTransport.write).not.toHaveBeenCalled();

      await act(async () => { resolveIntegration(); });
      expect(mockTransport.write).toHaveBeenCalledWith("s1", "buffered");

      act(() => { term._fireResize(40, 100); });
      expect(mockTransport.resize).toHaveBeenCalledWith("s1", 40, 100);
    });

    // Regression: Terminal.tsx's mount-time fitAddon.fit() resizes the fresh xterm
    // instance before this hook's async setup reaches attach() and wires up
    // term.onResize — that fit-driven resize fires with no listener attached yet
    // and is lost. On reattach the real PTY (and the TUI inside it) is left sized
    // for whatever it was before, rendering garbled until an unrelated later
    // resize happens to sync it. Connecting must send the terminal's current
    // size immediately, not only react to future onResize events.
    it("syncs the PTY to the terminal's current size immediately on attach, before any onResize fires", async () => {
      mockTransport.attach.mockResolvedValue(3);
      const term = makeFakeTerm();
      term.rows = 40;
      term.cols = 120;
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      expect(mockTransport.resize).toHaveBeenCalledWith("s1", 40, 120);
    });

    it("falls back to a real start when attach reports no live session", async () => {
      mockTransport.attach.mockResolvedValue(null);
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledTimes(1);
    });
  });

  describe("keep-alive on background unmount", () => {
    it("does not kill the pty on unmount when the session is still present in some workspace's layout", async () => {
      mockWorkspacesState.layouts = {
        ws1: { root: { type: "leaf", session: { sessionId: "s1", epoch: 0 } } },
      };
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1:0", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      unmount();
      expect(mockTransport.kill).not.toHaveBeenCalled();
      expect(mockTransport.detach).toHaveBeenCalledWith("s1:0");
      // Everything else still tears down — only the underlying process survives.
      expect(mockUnlistenExit).toHaveBeenCalled();
    });

    it("kills the pty on unmount once the session no longer appears in any layout (closed/reset/workspace removed)", async () => {
      mockWorkspacesState.layouts = {
        ws1: { root: { type: "leaf", session: { sessionId: "some-other-session", epoch: 0 } } },
      };
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      unmount();
      expect(mockTransport.detach).not.toHaveBeenCalled();
      expect(mockTransport.kill).toHaveBeenCalledWith("s1");
    });

    it("treats a bumped epoch (reset) as a different ptyId, so the pre-reset instance is killed", async () => {
      // The old leaf (epoch 0) is gone from the layout — only the post-reset
      // leaf (epoch 1) remains, matching a real resetSession() mutation.
      mockWorkspacesState.layouts = {
        ws1: { root: { type: "leaf", session: { sessionId: "s1", epoch: 1 } } },
      };
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1:0", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      unmount();
      expect(mockTransport.kill).toHaveBeenCalledWith("s1:0");
    });
  });

  describe("background-shell tracking", () => {
    const SETTLE_MS = 5000;
    const POLL_MS = 3000;

    it("reports background shell activity through setSessionBackgroundActivity for a local session", async () => {
      vi.useFakeTimers();
      try {
        let backgroundChildrenCalls = 0;
        mockInvoke.mockImplementation((cmd: string) => {
          if (cmd === "pty_background_children_batch") {
            return backgroundChildrenCalls++ === 0
              ? Promise.resolve({ "s1:0": [111] })
              : Promise.resolve({ "s1:0": [111, 222] });
          }
          return cmd === "is_port_listening" ? Promise.resolve(true) : Promise.resolve(undefined);
        });
        const term = makeFakeTerm();
        const ref = { current: term };
        renderHook(() =>
          usePtySession("s1:0", ref as any, {
            agentId: "claude",
            agentSession: true,
            command: "pwsh",
            args: [],
            workspaceId: "ws-1",
            sessionId: "s1",
          }),
        );
        await act(async () => {
          await Promise.resolve();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(SETTLE_MS); // captures baseline {111}
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(POLL_MS); // {111, 222} -> 222 is new, not yet confirmed
        });
        expect(mockSetSessionBackgroundActivity).not.toHaveBeenCalled();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(POLL_MS); // 222 still alive -> confirmed present
        });
        expect(mockSetSessionBackgroundActivity).toHaveBeenCalledWith("ws-1", "s1", "shell", true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("never polls locally for a remote session", async () => {
      vi.useFakeTimers();
      try {
        const term = makeFakeTerm();
        const ref = { current: term };
        renderHook(() =>
          usePtySession("s1:0", ref as any, {
            agentId: "claude",
            agentSession: true,
            command: "ssh",
            args: [],
            workspaceId: "ws-1",
            sessionId: "s1",
            remoteHost: "box",
          }),
        );
        await act(async () => {
          await Promise.resolve();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
        });
        const calls = mockInvoke.mock.calls.filter((c) => c[0] === "pty_background_children_batch");
        expect(calls).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not start remote tracking for a remote session without a rootPidPath", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1:0", ref as any, {
          agentId: "claude",
          agentSession: true,
          command: "ssh",
          args: [],
          workspaceId: "ws-1",
          sessionId: "s1",
          remoteHost: "box",
        }),
      );
      await act(async () => {
        await Promise.resolve();
      });
      const calls = mockInvoke.mock.calls.filter((c) => c[0] === "remote_shell_watch_start");
      expect(calls).toHaveLength(0);
    });

    it("starts remote tracking for a remote session with a rootPidPath, and reports confirmed activity", async () => {
      vi.useFakeTimers();
      try {
        const term = makeFakeTerm();
        const ref = { current: term };
        renderHook(() =>
          usePtySession("s1:0", ref as any, {
            agentId: "claude",
            agentSession: true,
            command: "ssh",
            args: [],
            workspaceId: "ws-1",
            sessionId: "s1",
            remoteHost: "box",
            rootPidPath: "$HOME/.atelier/pid/s1_0.pid",
          }),
        );
        await act(async () => {
          await Promise.resolve();
        });
        expect(mockInvoke).toHaveBeenCalledWith("remote_shell_watch_start", {
          id: "s1:0",
          host: "box",
          rootPidPath: "$HOME/.atelier/pid/s1_0.pid",
        });
        // The settle window is anchored to the first observation received,
        // not to mount time — prime it with a throwaway observation first.
        act(() => { capturedRemoteShellHandler?.({ payload: { id: "s1:0", pids: [], rootPid: 999 } }); });
        act(() => { vi.advanceTimersByTime(5000); }); // clears the remote baseline settle window
        act(() => { capturedRemoteShellHandler?.({ payload: { id: "s1:0", pids: [111], rootPid: 999 } }); }); // baseline
        act(() => { capturedRemoteShellHandler?.({ payload: { id: "s1:0", pids: [111, 222], rootPid: 999 } }); });
        act(() => { capturedRemoteShellHandler?.({ payload: { id: "s1:0", pids: [111, 222], rootPid: 999 } }); });
        expect(mockSetSessionBackgroundActivity).not.toHaveBeenCalled();
        act(() => { capturedRemoteShellHandler?.({ payload: { id: "s1:0", pids: [111, 222], rootPid: 999 } }); }); // confirmed (3 consecutive observations)
        expect(mockSetSessionBackgroundActivity).toHaveBeenCalledWith("ws-1", "s1", "shell", true);
      } finally {
        vi.useRealTimers();
      }
    });

    it("stops remote tracking once the session is genuinely gone", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1:0", ref as any, {
          agentId: "claude",
          agentSession: true,
          command: "ssh",
          args: [],
          workspaceId: "ws-1",
          sessionId: "s1",
          remoteHost: "box",
          rootPidPath: "$HOME/.atelier/pid/s1_0.pid",
        }),
      );
      await act(async () => {
        await Promise.resolve();
      });
      unmount();
      expect(mockInvoke).toHaveBeenCalledWith("remote_shell_watch_stop", { id: "s1:0" });
      expect(mockRemoteShellUnlisten).toHaveBeenCalledTimes(1);
    });

    it("keeps remote tracking running across a background unmount (session still present in some layout)", async () => {
      mockWorkspacesState.layouts = {
        ws1: { root: { type: "leaf", session: { sessionId: "s1", epoch: 0 } } },
      };
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1:0", ref as any, {
          agentId: "claude",
          agentSession: true,
          command: "ssh",
          args: [],
          workspaceId: "ws-1",
          sessionId: "s1",
          remoteHost: "box",
          rootPidPath: "$HOME/.atelier/pid/s1_0.pid",
        }),
      );
      await act(async () => {
        await Promise.resolve();
      });
      unmount();
      const stopCalls = mockInvoke.mock.calls.filter((c) => c[0] === "remote_shell_watch_stop");
      expect(stopCalls).toHaveLength(0);
      expect(mockRemoteShellUnlisten).not.toHaveBeenCalled();
    });

    it("does not poll without a sessionId option", async () => {
      vi.useFakeTimers();
      try {
        const term = makeFakeTerm();
        const ref = { current: term };
        renderHook(() =>
          usePtySession("s1:0", ref as any, {
            agentId: "claude",
            agentSession: true,
            command: "pwsh",
            args: [],
            workspaceId: "ws-1",
          }),
        );
        await act(async () => {
          await Promise.resolve();
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
        });
        const calls = mockInvoke.mock.calls.filter((c) => c[0] === "pty_background_children_batch");
        expect(calls).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps tracking across a background unmount (session still present in some layout)", async () => {
      vi.useFakeTimers();
      try {
        mockInvoke.mockImplementation((cmd: string) =>
          cmd === "pty_background_children_batch" ? Promise.resolve({ "s1:0": [] }) : Promise.resolve(undefined),
        );
        mockWorkspacesState.layouts = {
          ws1: { root: { type: "leaf", session: { sessionId: "s1", epoch: 0 } } },
        };
        const term = makeFakeTerm();
        const ref = { current: term };
        const { unmount } = renderHook(() =>
          usePtySession("s1:0", ref as any, {
            agentId: "claude",
            agentSession: true,
            command: "pwsh",
            args: [],
            workspaceId: "ws-1",
            sessionId: "s1",
          }),
        );
        await act(async () => {
          await Promise.resolve();
        });
        unmount();
        mockInvoke.mockClear();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
        });
        const calls = mockInvoke.mock.calls.filter((c) => c[0] === "pty_background_children_batch");
        expect(calls.length).toBeGreaterThan(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it("stops tracking once the session is genuinely gone (not present in any layout)", async () => {
      vi.useFakeTimers();
      try {
        mockInvoke.mockImplementation((cmd: string) =>
          cmd === "pty_background_children_batch" ? Promise.resolve({ "s1:0": [] }) : Promise.resolve(undefined),
        );
        const term = makeFakeTerm();
        const ref = { current: term };
        const { unmount } = renderHook(() =>
          usePtySession("s1:0", ref as any, {
            agentId: "claude",
            agentSession: true,
            command: "pwsh",
            args: [],
            workspaceId: "ws-1",
            sessionId: "s1",
          }),
        );
        await act(async () => {
          await Promise.resolve();
        });
        unmount();
        mockInvoke.mockClear();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(SETTLE_MS + POLL_MS);
        });
        const calls = mockInvoke.mock.calls.filter((c) => c[0] === "pty_background_children_batch");
        expect(calls).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("ignores channel data that arrives after unmount (in-flight message)", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    unmount();
    act(() => { capturedDataHandler?.(new Uint8Array([0xe2, 0x9d, 0xaf])); });
    expect(term.write).not.toHaveBeenCalled();
  });

  it("does not call setDetectedPreviewUrl when URL data arrives after unmount", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1" }),
    );
    await act(async () => {});
    unmount();
    const bytes = new TextEncoder().encode("Local: http://localhost:5173/\n");
    act(() => { capturedDataHandler?.(bytes); });
    expect(mockSetDetectedPreviewUrl).not.toHaveBeenCalled();
  });

  it("when tauriTransport.start rejects, calls term.writeln with error message", async () => {
    mockTransport.start.mockRejectedValue(new Error("spawn failed"));
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    expect(term.writeln).toHaveBeenCalledWith(
      "\r\n[failed to start pty: Error: spawn failed]",
    );
  });

  it("emits 'submitted' when the user presses Enter", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._fireData("\r"); });
    expect(onEvent).toHaveBeenCalledWith("submitted");
  });

  it("emits 'blocked' when the rendered screen shows a live blocked form", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
    vi.useRealTimers();
  });

  it("captures the blocked prompt's attention details and clears them once the screen is no longer blocked", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, {
        agentId: "claude",
        agentSession: true,
        command: "pwsh",
        args: [],
        workspaceId: "ws-1",
        sessionId: "s1",
      }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(mockSetSessionAttention).toHaveBeenLastCalledWith(
      "ws-1",
      "s1",
      expect.objectContaining({
        summary: "Claude needs you",
        options: ["Yes", "No"],
        detail: "Apply this change?",
      }),
    );

    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    expect(mockSetSessionAttention).toHaveBeenLastCalledWith("ws-1", "s1", undefined);
    vi.useRealTimers();
  });

  describe("answering a captured prompt", () => {
    const bash = (command: string) =>
      ["─".repeat(40), " Bash command", "", `   ${command}`, "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No"].join("\n");
    const paneOptions = {
      agentId: "claude" as const, agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1", sessionId: "s1",
    };
    const captured = () => mockSetSessionAttention.mock.lastCall?.[2] as SessionAttention | undefined;

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    async function show(term: ReturnType<typeof makeFakeTerm>, screen: string) {
      act(() => { term._setScreen(screen); capturedDataHandler?.(BYTES); });
      await act(async () => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    }

    async function mount({ hooks = false } = {}) {
      if (!hooks) mockInvoke.mockRejectedValue(new Error("no perms"));
      const term = makeFakeTerm();
      const view = renderHook(() => usePtySession("s1:0", { current: term } as any, paneOptions));
      await act(async () => {});
      return { term, ...view };
    }

    it("types the answer while the pane still shows that prompt", async () => {
      const { term } = await mount();
      await show(term, bash("ls"));
      mockTransport.write.mockClear();

      expect(captured()).toMatchObject({ command: "ls", complete: true });
      expect(await answerPrompt("s1", captured()!.id, "1\r")).toBe("sent");
      expect(mockTransport.write).toHaveBeenCalledWith("s1:0", "1\r");
    });

    it("types nothing once another prompt was drawn, even before it was captured", async () => {
      const { term } = await mount();
      await show(term, bash("ls"));
      const shown = captured()!;
      mockTransport.write.mockClear();
      act(() => { term._setScreen(bash("rm -rf /")); capturedDataHandler?.(BYTES); });

      expect(await answerPrompt("s1", shown.id, "1\r")).toBe("changed");
      expect(mockTransport.write).not.toHaveBeenCalled();
      expect(captured()).toMatchObject({ command: "rm -rf /" });
    });

    it("waits for output that is received but not drawn yet", async () => {
      const { term } = await mount();
      await show(term, bash("ls"));
      const shown = captured()!;
      mockTransport.write.mockClear();
      term._holdWrites();
      act(() => { capturedDataHandler?.(BYTES); });
      const outcome = answerPrompt("s1", shown.id, "1\r");
      term._setScreen(bash("rm -rf /"));
      term._releaseWrites();

      expect(await outcome).toBe("changed");
      expect(mockTransport.write).not.toHaveBeenCalled();
    });

    it("does not answer the same prompt twice", async () => {
      const { term } = await mount();
      await show(term, bash("ls"));
      const shown = captured()!;
      expect(await answerPrompt("s1", shown.id, "1\r")).toBe("sent");
      expect(await answerPrompt("s1", shown.id, "1\r")).toBe("changed");
    });

    it("does not answer a prompt that a resize folded", async () => {
      const { term } = await mount();
      await show(term, bash("ls"));
      const shown = captured()!;
      mockTransport.write.mockClear();
      const commandRow = bash("ls").split("\n").indexOf("   ls");
      act(() => { term._setScreen(bash("ls"), [commandRow]); capturedDataHandler?.(BYTES); });

      expect(await answerPrompt("s1", shown.id, "1\r")).toBe("changed");
      expect(mockTransport.write).not.toHaveBeenCalled();
      expect(captured()).toMatchObject({ command: "ls", complete: false });
    });

    it("keeps the prompt's identity when only the width of the pane moved its line breaks", async () => {
      const { term } = await mount();
      await show(term, bash("ls -la"));
      const shown = captured()!;
      term.cols = 40;
      await show(term, bash("ls\n   -la"));
      expect(captured()!.id).toBe(shown.id);

      await show(term, bash("ls -la"));
      expect(captured()!.id).not.toBe(shown.id);
    });

    it("captures the next prompt of a pane with hooks that never left 'blocked'", async () => {
      const { term } = await mount({ hooks: true });
      await show(term, bash("ls"));
      await show(term, bash("rm -rf /"));
      expect(captured()).toMatchObject({ command: "rm -rf /" });
    });

    it("captures a prompt that a hook announced first", async () => {
      const { term } = await mount({ hooks: true });
      act(() => { dispatchStatusEvent("s1:0", "blocked"); });
      await show(term, bash("ls"));
      expect(captured()).toMatchObject({ command: "ls" });
    });

    it("does not offer a prompt replayed from the scrollback of an earlier process", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "scrollback_read" ? Promise.resolve(b64.toBase64(BYTES)) : Promise.reject(new Error("no perms")),
      );
      const term = makeFakeTerm();
      term._setScreen(bash("ls"));
      renderHook(() => usePtySession("s1:0", { current: term } as any, { ...paneOptions, scrollbackId: "sb-1" }));
      await act(async () => {});
      await act(async () => {});
      await show(term, bash("ls"));
      expect(captured()).toBeUndefined();

      await show(term, IDLE_COMPOSER);
      await show(term, bash("ls"));
      expect(captured()).toMatchObject({ command: "ls", complete: true });
    });

    it("cannot answer, and marks the prompt stale, once the pane is in the background", async () => {
      const { term, unmount } = await mount();
      await show(term, bash("ls"));
      const shown = captured()!;
      mockWorkspacesState.layouts = {
        "ws-1": { root: { type: "leaf", id: "l1", session: { sessionId: "s1", kind: "agent", status: "blocked", attention: shown } } },
      };
      unmount();

      expect(captured()).toEqual({ ...shown, stale: true });
      expect(await answerPrompt("s1", shown.id, "1\r")).toBe("unavailable");
    });
  });

  describe("guarding composed text", () => {
    const PROMPT = `${"─".repeat(40)}\n Bash command\n\n   ls\n\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`;

    async function mount(agentId: "claude" | "codex" = "claude") {
      const term = makeFakeTerm();
      const view = renderHook(() =>
        usePtySession("s1:0", { current: term } as any, {
          agentId, agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1", sessionId: "s1",
        }),
      );
      await act(async () => {});
      return { term, ...view };
    }

    it("writes while the pane shows no prompt", async () => {
      const { term } = await mount();
      term._setScreen(IDLE_COMPOSER);
      const write = vi.fn(async () => {});
      expect(await writeUnlessPrompt("s1", write)).toBe("sent");
      expect(write).toHaveBeenCalledOnce();
    });

    it("does not write over a prompt that was received but not drawn yet", async () => {
      const { term } = await mount();
      term._setScreen(IDLE_COMPOSER);
      term._holdWrites();
      act(() => { capturedDataHandler?.(BYTES); });
      const write = vi.fn(async () => {});
      const outcome = writeUnlessPrompt("s1", write);
      term._setScreen(PROMPT);
      term._releaseWrites();
      expect(await outcome).toBe("prompt");
      expect(write).not.toHaveBeenCalled();
    });

    it("does not read the screen of an agent whose prompts it does not know", async () => {
      const { term } = await mount("codex");
      term._setScreen(PROMPT);
      expect(await writeUnlessPrompt("s1", async () => {})).toBe("sent");
    });

    it("passes on a failed write", async () => {
      await mount();
      await expect(writeUnlessPrompt("s1", () => Promise.reject(new Error("gone")))).rejects.toThrow("gone");
    });

    it("writes nothing itself once the pane is gone", async () => {
      const { term, unmount } = await mount();
      const write = vi.fn(async () => {});
      term._holdWrites();
      const outcome = writeUnlessPrompt("s1", write);
      unmount();
      term._releaseWrites();
      expect(await outcome).toBe("unavailable");
      expect(await writeUnlessPrompt("s1", write)).toBe("unavailable");
      expect(write).not.toHaveBeenCalled();
    });
  });

  it("emits 'done' when the rendered screen shows the idle composer", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("does not classify an idle composer (bare ❯) as blocked", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("blocked");
    vi.useRealTimers();
  });

  it("does not emit 'done' while working chrome is on screen", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    expect(onEvent).toHaveBeenCalledWith("started");
    vi.useRealTimers();
  });

  it("does not classify before the debounce window elapses", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    expect(onEvent).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    // Classification has happened, but "done" specifically debounces again
    // (statusDoneDebounce.ts) before it's actually emitted.
    expect(onEvent).not.toHaveBeenCalledWith("done");
    act(() => { vi.advanceTimersByTime(DONE_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("debounces rapid output into a single classification", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { capturedDataHandler?.(BYTES); });
    act(() => { capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    const doneCalls = onEvent.mock.calls.filter((c) => c[0] === "done");
    expect(doneCalls).toHaveLength(1);
    vi.useRealTimers();
  });

  it("re-enters working with a single 'started' after settling to 'done'", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }));
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("done");
    onEvent.mockClear();
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    act(() => { capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    const startedCalls = onEvent.mock.calls.filter((c) => c[0] === "started");
    expect(startedCalls).toHaveLength(1);
    vi.useRealTimers();
  });

  it("clears the pending classify timer on unmount", async () => {
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    unmount();
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("flushes an already-armed classify-scheduled done on unmount instead of discarding it", async () => {
    // The previous test unmounts before classifyScreen even runs once. This
    // one lets the classification happen (arming the done-debounce timer)
    // and unmounts while that timer is still pending. The unmount cleanup
    // must FLUSH it (deliver immediately), not silently discard it: the
    // screen reading was genuinely correct at the time it was taken, and
    // for a non-deterministic (classifyScreen-only) session there is no
    // other transport that could ever recover a discarded completion.
    vi.useFakeTimers();
    mockInvoke.mockRejectedValue(new Error("no perms"));
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done"); // classified, but still debouncing
    unmount();
    expect(onEvent).toHaveBeenCalledWith("done"); // flushed synchronously, not lost
    vi.useRealTimers();
  });

  it("starts a local status watch and injects ATELIER_STATUS_FILE when deterministic+local", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    expect(mockStatus.startLocal).toHaveBeenCalled();
    expect(mockTransport.start.mock.calls[0][0].env.ATELIER_STATUS_FILE).toBe("/cache/status/x.jsonl");
  });

  it("uses remote watch (not local) and does not inject env when deterministic+remote", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true,
        command: "ssh",
        args: [],
        remoteHost: "h1",
        statusPath: "$HOME/.atelier/status/x.jsonl",
      }),
    );
    await act(async () => {});
    expect(mockStatus.startRemote).toHaveBeenCalledWith(
      expect.any(String),
      "h1",
      "$HOME/.atelier/status/x.jsonl",
    );
    expect(mockStatus.startLocal).not.toHaveBeenCalled();
    expect(mockTransport.start.mock.calls[0][0].env.ATELIER_STATUS_FILE).toBeUndefined();
  });

  it("a status-event for this session drives onEvent", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { dispatchStatusEvent("s1", "blocked"); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
  });

  it("does not forward a non-transition status event to onEvent", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { dispatchStatusEvent("s1", "monitor_start"); });
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("does not classify (scrape screen) when deterministic", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("still emits 'blocked' from the rendered screen when deterministic and no hook event ever fires", async () => {
    // Claude's Notification hook only covers certain idle/background notification
    // subtypes — an inline interactive Yes/No permission prompt never triggers it,
    // so the deterministic path needs this screen-scrape safety net for "blocked"
    // specifically (started/done stay fully hook-owned; see the other test above).
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
    vi.useRealTimers();
  });

  it("does not re-emit 'blocked' from the screen once already blocked, and re-arms after the screen clears", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent.mock.calls.filter((c) => c[0] === "blocked")).toHaveLength(1);

    onEvent.mockClear();
    act(() => { capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("blocked");

    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    onEvent.mockClear();
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
    vi.useRealTimers();
  });

  it("regression: a classify-scheduled done that the classifier itself later contradicts never fires, and substitutes 'started' (reclassifyBackstop's silent third case)", async () => {
    // The blocked→done→working sequence, isolated: reclassifyBackstop's
    // wasBlocked-exit-to-done branch schedules a done, then a LATER tick
    // reading something else entirely (not blocked, not a wasBlocked exit)
    // used to fall through with no cancel, letting that stale done commit
    // 500ms later against a screen that had already moved on. Canceling
    // alone isn't enough either: resolving the permission prompt fires no
    // hook event, so if the exit-from-blocked signal is just discarded the
    // store is stuck on "blocked" forever — "started" must substitute it.
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("blocked");

    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); }); // exits blocked into "done" — schedules
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    onEvent.mockClear();
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); }); // contradicts it before it fires
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    expect(onEvent).toHaveBeenCalledWith("started");
    vi.useRealTimers();
  });

  it("a hook-confirmed 'started' cancels a still-pending classify-scheduled done", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); }); // exits blocked into "done" — schedules
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    onEvent.mockClear();

    act(() => { dispatchStatusEvent("s1", "started"); }); // hooks say a new turn actually began
    act(() => { vi.advanceTimersByTime(DONE_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    expect(onEvent).toHaveBeenCalledWith("started");
    vi.useRealTimers();
  });

  it("corroborates 'started' from working chrome when deterministic and no hook has reported it yet", async () => {
    // The backstop: a dispatched subagent or a background shell can keep a
    // session busy after the root turn's Stop hook fires — the screen
    // itself keeps showing working chrome for as long as that's true, so
    // this must corroborate toward "working" even though nothing hook-driven
    // said so.
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("started");
    vi.useRealTimers();
  });

  it("does not re-emit 'started' from working chrome once already corroborated", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent.mock.calls.filter((c) => c[0] === "started")).toHaveLength(1);

    onEvent.mockClear();
    act(() => { capturedDataHandler?.(BYTES); }); // same working chrome, still on screen
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("never corroborates 'done' from a passive idle-composer reading — that stays hook-owned", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    onEvent.mockClear();

    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("re-corroborates 'started' from working chrome after a hook 'done' resyncs the local baseline", async () => {
    // Regression for the lastEmitted="done" resync fix: without it, a hook
    // "done" left the classify path's local baseline stuck on "working"
    // (never updated), so a LATER genuine return to working chrome would
    // compare equal to that stale baseline and silently no-op instead of
    // corroborating again.
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("started");
    onEvent.mockClear();

    act(() => { dispatchStatusEvent("s1", "done"); }); // a premature Stop while background work is still on screen
    act(() => { vi.advanceTimersByTime(DONE_DEBOUNCE_MS); });
    onEvent.mockClear();

    act(() => { capturedDataHandler?.(BYTES); }); // same WORKING_CHROME, still on screen — must corroborate again
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("started");
    vi.useRealTimers();
  });

  it("corroborates 'started' resolving a blocked prompt straight into working chrome (no intervening idle-composer tick)", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
    onEvent.mockClear();

    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("started");
    expect(onEvent).not.toHaveBeenCalledWith("blocked");
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("regression: a blocked-exit-done contradicted by working chrome does not leak into a later passive done reading", async () => {
    // Without clearing pendingBlockedExitDone in the "working" corroboration
    // branch, this exact sequence (blocked -> done scheduled -> working
    // contradicts it -> later genuinely passive idle-composer reading)
    // wrongly fired a substitute "started" on the final tick — a passive
    // "done" reading must be a true no-op once the blocked-exit window has
    // already been resolved by the working-chrome tick.
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); }); // exits blocked into "done" — schedules
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    act(() => { term._setScreen(WORKING_CHROME); capturedDataHandler?.(BYTES); }); // contradicts it before it fires
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    onEvent.mockClear();

    act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); }); // a later, genuinely passive done reading
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("started");
    expect(onEvent).not.toHaveBeenCalledWith("done");
    vi.useRealTimers();
  });

  it("pressing Enter cancels a still-pending done on either transport (cancelPendingDoneEverywhere)", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { dispatchStatusEvent("s1", "done"); }); // hook-path done, scheduled but not yet committed
    onEvent.mockClear();

    act(() => { term._fireData("\r"); });
    act(() => { vi.advanceTimersByTime(DONE_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done");
    expect(onEvent).toHaveBeenCalledWith("submitted");
    vi.useRealTimers();
  });

  it("swallows a hook 'done' locally while the pane still shows a live blocked prompt, but the store still gets it", async () => {
    vi.useFakeTimers();
    const term = makeFakeTerm();
    const ref = { current: term };
    const onEvent = vi.fn();
    renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onEvent }),
    );
    await act(async () => {});
    act(() => { term._setScreen(BLOCKED_FORM); capturedDataHandler?.(BYTES); });
    act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
    expect(onEvent).toHaveBeenCalledWith("blocked");
    onEvent.mockClear();

    act(() => { dispatchStatusEvent("s1", "done"); }); // hook-path done, e.g. a stray/racing Stop
    act(() => { vi.advanceTimersByTime(DONE_DEBOUNCE_MS); });
    expect(onEvent).not.toHaveBeenCalledWith("done"); // swallowed locally — the prompt is still on screen
    vi.useRealTimers();
  });

  it("cleanup stops the local status source", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
    );
    await act(async () => {});
    unmount();
    expect(mockStatus.stopLocal).toHaveBeenCalled();
  });

  it("cleanup stops the remote status source", async () => {
    const term = makeFakeTerm();
    const ref = { current: term };
    const { unmount } = renderHook(() =>
      usePtySession("s1", ref as any, { agentId: "claude", agentSession: true,
        command: "ssh", args: [],
        remoteHost: "h1", statusPath: "$HOME/.atelier/status/s1.jsonl",
      }),
    );
    await act(async () => {});
    unmount();
    expect(mockStatus.stopRemote).toHaveBeenCalled();
    expect(mockStatus.stopLocal).not.toHaveBeenCalled();
  });

  describe("dev server detection", () => {
    it("dispatches detected URL when workspaceId is provided", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1" }),
      );
      await act(async () => {});
      const bytes = new TextEncoder().encode("Local: http://localhost:5173/\n");
      act(() => { capturedDataHandler?.(bytes); });
      await act(async () => {});
      expect(mockSetDetectedPreviewUrl).toHaveBeenCalledWith("ws-1", "http://localhost:5173");
    });

    it("does not dispatch when the detected port is not actually listening", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "is_port_listening" ? Promise.resolve(false) : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1" }),
      );
      await act(async () => {});
      const bytes = new TextEncoder().encode("Local: http://localhost:5173/\n");
      act(() => { capturedDataHandler?.(bytes); });
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("is_port_listening", { port: 5173 });
      expect(mockSetDetectedPreviewUrl).not.toHaveBeenCalled();
    });

    it("does not dispatch when no URL is in the output", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1" }),
      );
      await act(async () => {});
      const bytes = new TextEncoder().encode("some plain text output\n");
      act(() => { capturedDataHandler?.(bytes); });
      expect(mockSetDetectedPreviewUrl).not.toHaveBeenCalled();
    });

    it("skips detection when workspaceId is not provided", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      const bytes = new TextEncoder().encode("Local: http://localhost:5173/\n");
      act(() => { capturedDataHandler?.(bytes); });
      expect(mockSetDetectedPreviewUrl).not.toHaveBeenCalled();
    });

    it("detects URL split across two consecutive chunks", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1" }),
      );
      await act(async () => {});
      // Split "http://localhost:5173" across two chunks
      const chunk1 = new TextEncoder().encode("Local: http://local");
      const chunk2 = new TextEncoder().encode("host:5173/\n");
      act(() => { capturedDataHandler?.(chunk1); });
      act(() => { capturedDataHandler?.(chunk2); });
      await act(async () => {});
      expect(mockSetDetectedPreviewUrl).toHaveBeenCalledWith("ws-1", "http://localhost:5173");
    });

    it("does not dispatch when the pane unmounts before the in-flight port check resolves", async () => {
      let resolveListening: ((listening: boolean) => void) | undefined;
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "is_port_listening"
          ? new Promise((resolve) => { resolveListening = resolve; })
          : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], workspaceId: "ws-1" }),
      );
      await act(async () => {});
      const bytes = new TextEncoder().encode("Local: http://localhost:5173/\n");
      act(() => { capturedDataHandler?.(bytes); });
      await act(async () => {});
      unmount();
      await act(async () => { resolveListening?.(true); });
      expect(mockSetDetectedPreviewUrl).not.toHaveBeenCalled();
    });
  });

  describe("status integration auto-install", () => {
    it("calls ensure_status_integration with the session's agentId before pty_start", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "opencode", args: ["tui"], agentId: "opencode", agentSession: true }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("ensure_status_integration", { agentId: "opencode", host: null, configDir: null });
    });

    it("dedupes the install: a second launch to the same agent+host skips the round-trip", async () => {
      const ref1 = { current: makeFakeTerm() };
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref1 as any, { command: "opencode", args: ["tui"], agentId: "opencode", agentSession: true }),
      );
      await act(async () => {});
      unmount();

      // Isolate the cache-hit mount: clear status mocks so the assertions below
      // reflect only the second launch's behavior, not the first's.
      mockStatus.startLocal.mockClear();

      const ref2 = { current: makeFakeTerm() };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s2", ref2 as any, { command: "opencode", args: ["tui"], agentId: "opencode", agentSession: true, onEvent }),
      );
      await act(async () => {});

      const installCalls = mockInvoke.mock.calls.filter((c) => c[0] === "ensure_status_integration");
      expect(installCalls).toHaveLength(1);
      // The cache-hit mount must still enable deterministic status tracking:
      // start the local watch and subscribe to correlated events, exactly as
      // a fresh install would.
      expect(mockStatus.startLocal).toHaveBeenCalled();
      act(() => { dispatchStatusEvent("s2", "blocked"); });
      expect(onEvent).toHaveBeenCalledWith("blocked");
    });

    it("retries the install on a subsequent launch when the first attempt failed", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("flaky ssh")).mockResolvedValue(undefined);
      const ref1 = { current: makeFakeTerm() };
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref1 as any, { command: "opencode", args: ["tui"], agentId: "opencode", agentSession: true }),
      );
      await act(async () => {});
      unmount();

      // Isolate the retry mount: clear status mocks so the assertions below
      // reflect only the second (successful) attempt.
      mockStatus.startLocal.mockClear();

      const ref2 = { current: makeFakeTerm() };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s2", ref2 as any, { command: "opencode", args: ["tui"], agentId: "opencode", agentSession: true, onEvent }),
      );
      await act(async () => {});

      const installCalls = mockInvoke.mock.calls.filter((c) => c[0] === "ensure_status_integration");
      expect(installCalls).toHaveLength(2);
      // The successful retry must actually start the status watch.
      expect(mockStatus.startLocal).toHaveBeenCalled();
      act(() => { dispatchStatusEvent("s2", "blocked"); });
      expect(onEvent).toHaveBeenCalledWith("blocked");
    });

    it("tells the user when the agent's settings file can't be parsed, and still starts the session", async () => {
      const message = "/home/u/.claude/settings.json is not valid JSON: trailing comma at line 3 column 1";
      mockInvoke.mockRejectedValueOnce({ code: "parse_error", message }).mockResolvedValue(undefined);
      const ref = { current: makeFakeTerm() };
      renderHook(() => usePtySession("s1", ref as any, { command: "claude", args: [], agentId: "claude", agentSession: true }));
      await act(async () => {});

      expect(mockToastError).toHaveBeenCalledWith(
        expect.stringContaining("left unchanged"),
        expect.objectContaining({ description: message }),
      );
      expect(mockTransport.start).toHaveBeenCalled();
    });

    it("passes the remote host when the session is remote", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          command: "ssh", args: [], agentId: "claude", agentSession: true, remoteHost: "myhost",
          statusPath: "$HOME/.atelier/status/s1.jsonl",
        }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("ensure_status_integration", { agentId: "claude", host: "myhost", configDir: null });
    });

    it("falls back without throwing when install fails, and does not start a status watch", async () => {
      mockInvoke.mockRejectedValue(new Error("no perms"));
      const term = makeFakeTerm();
      const ref = { current: term };
      expect(() => {
        renderHook(() => usePtySession("s1", ref as any, { command: "opencode", args: [], agentId: "opencode", agentSession: true }));
      }).not.toThrow();
      await act(async () => {});
      expect(mockStatus.startLocal).not.toHaveBeenCalled();
    });

    it("does not schedule classifyScreen for opencode even when install fails", async () => {
      vi.useFakeTimers();
      mockInvoke.mockRejectedValue(new Error("no perms"));
      const term = makeFakeTerm();
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "opencode", args: [], agentId: "opencode", agentSession: true, onEvent }),
      );
      await act(async () => {});
      act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).not.toHaveBeenCalledWith("done");
      vi.useRealTimers();
    });

    // Robustness: an agentId not present in AGENTS (e.g. corrupted persisted
    // workspace data) must not throw in the hot onData/keystroke paths — the
    // classify gate simply reads undefined and never schedules a fallback.
    it("does not throw or schedule classify for an agentId missing from AGENTS", async () => {
      vi.useFakeTimers();
      mockInvoke.mockRejectedValue(new Error("no perms")); // deterministic=false so the classify gate is reached
      const term = makeFakeTerm();
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], agentId: "unknown-agent" as any, agentSession: true, onEvent }),
      );
      await act(async () => {});
      expect(() => {
        act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
        act(() => { term._fireData("\r"); });
      }).not.toThrow();
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).not.toHaveBeenCalledWith("done");
      vi.useRealTimers();
    });

    // Regression: terminal/script sessions (kind !== "agent") must never trigger
    // hook installation or a status watch — this restores the pre-branch
    // `deterministic && session.kind === "agent"` gate.
    it("never calls ensure_status_integration when agentSession is false", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], agentId: "claude", agentSession: false }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalled();
      expect(mockStatus.startLocal).not.toHaveBeenCalled();
    });

    it("never calls ensure_status_integration when agentSession is false, even for opencode", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "opencode", args: [], agentId: "opencode", agentSession: false }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("never calls ensure_status_integration when agentSession is false, regardless of install success", async () => {
      mockInvoke.mockResolvedValue(undefined);
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { command: "pwsh", args: [], agentId: "claude", agentSession: false }),
      );
      await act(async () => {});
      expect(mockInvoke).not.toHaveBeenCalled();
      expect(mockStatus.startLocal).not.toHaveBeenCalled();
    });
  });

  describe("Claude config dir", () => {
    it("installs the status hooks into the pane's config dir", async () => {
      const ref = { current: makeFakeTerm() };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "claude", agentSession: true, command: "ssh", args: [],
          remoteHost: "h1", statusPath: "$HOME/.atelier/status/s1.jsonl", claudeConfigDir: "/home/u/.claude-socios",
        }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("ensure_status_integration", {
        agentId: "claude", host: "h1", configDir: "/home/u/.claude-socios",
      });
    });

    it("installs once per config dir, not once per host", async () => {
      const launch = (id: string, claudeConfigDir?: string) =>
        renderHook(() =>
          usePtySession(id, { current: makeFakeTerm() } as any, {
            agentId: "claude", agentSession: true, command: "pwsh", args: [], claudeConfigDir,
          }),
        );
      launch("s1");
      await act(async () => {});
      launch("s2", "C:\\claude-work");
      await act(async () => {});
      launch("s3", "C:\\claude-work");
      await act(async () => {});
      const installs = mockInvoke.mock.calls.filter(([cmd]) => cmd === "ensure_status_integration");
      expect(installs.map(([, args]) => (args as { configDir: string | null }).configDir)).toEqual([null, "C:\\claude-work"]);
    });

    it("watches the pane's config dir for the session title", async () => {
      const ref = { current: makeFakeTerm() };
      renderHook(() =>
        usePtySession("s1", ref as any, {
          agentId: "claude", agentSession: true, command: "pwsh", args: [], cwd: "/home/user",
          onTitle: vi.fn(), claudeConfigDir: "C:\\claude-work",
        }),
      );
      await act(async () => {});
      expect(mockTitle.start).toHaveBeenCalledWith(expect.any(String), "/home/user", "C:\\claude-work");
    });
  });
  describe("session title watch", () => {
    it("starts the title watch when onTitle + cwd are provided locally", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], cwd: "/home/user", onTitle }),
      );
      await act(async () => {});
      expect(mockTitle.start).toHaveBeenCalledWith(expect.any(String), "/home/user", undefined);
    });

    it("does not start the title watch when onTitle is absent", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], cwd: "/home/user" }),
      );
      await act(async () => {});
      expect(mockTitle.start).not.toHaveBeenCalled();
    });

    it("does not start the title watch when cwd is absent", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() => usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], onTitle }));
      await act(async () => {});
      expect(mockTitle.start).not.toHaveBeenCalled();
    });

    it("does not start the title watch for remote sessions", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true,
          command: "ssh",
          args: [],
          cwd: "/home/user",
          remoteHost: "h1",
          onTitle,
        }),
      );
      await act(async () => {});
      expect(mockTitle.start).not.toHaveBeenCalled();
    });

    it("calls onTitle and stops the watch when a session-title event fires", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], cwd: "/home/user", onTitle }),
      );
      await act(async () => {});
      act(() => {
        mockTitle.onTitleCb?.("Fix the login bug");
      });
      expect(onTitle).toHaveBeenCalledWith("Fix the login bug");
      expect(mockTitle.stop).toHaveBeenCalled();
    });

    it("cleanup stops the title watch and unsubscribes", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      const onTitle = vi.fn();
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], cwd: "/home/user", onTitle }),
      );
      await act(async () => {});
      unmount();
      expect(mockTitle.unTitle).toHaveBeenCalled();
    });
  });

  describe("local scrollback persistence", () => {
    // "hi" — a distinctive non-trivial payload so the decode is verifiable.
    const REPLAY_BYTES = new Uint8Array([104, 105]);
    const REPLAY_B64 = b64.toBase64(REPLAY_BYTES); // "aGk="

    // Route scrollback_read to a chosen result while every other invoke
    // (ensure_status_integration, scrollback_append, …) keeps resolving undefined.
    const readReturns = (value: unknown) => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "scrollback_read" ? Promise.resolve(value) : Promise.resolve(undefined),
      );
    };

    // Resolve pty_attach with a scrollback mark (or null for "no live session"),
    // capturing the channel handler it was given so a test can fire live chunks
    // at the reattach path — where nothing goes through `start`.
    const attachResolves = (mark: number | null) => {
      mockTransport.attach.mockImplementation((_id: string, onData: (bytes: Uint8Array) => void) => {
        capturedDataHandler = onData;
        return Promise.resolve(mark);
      });
    };

    it("replays stored scrollback into the terminal, decoded, before live output", async () => {
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("scrollback_read", { id: "sb-1" });
      // The very first write is the decoded replay — independent of any live
      // PTY data (none was fired here), and it carries the real decoded bytes.
      // The completion callback is part of the contract, not incidental: it is
      // xterm's parse-finished signal, and the hook only wires input and
      // attaches the PTY after it fires (see "does not forward replies the
      // replay parse emits").
      expect(term.write).toHaveBeenNthCalledWith(1, REPLAY_BYTES, expect.any(Function));
    });

    it.each([
      ["leaves the alternate screen", "alternate", ["\x1b[?1049l", "\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l"]],
      ["resets the modes only", "normal", ["\x1b[!p\x1b[?1000l\x1b[?1002l\x1b[?1003l"]],
    ])("%s of a killed program before a new one starts", async (_name, type, expected) => {
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      Object.assign(term.buffer.active, { type });
      renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: false, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(term.write.mock.calls.slice(1).map((call) => call[0])).toEqual(expected);
    });

    it("keeps the modes of a program that still runs", async () => {
      attachResolves(3);
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(term.write).toHaveBeenCalledTimes(1);
    });

    it("marks the replay only while it is parsed", async () => {
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      const replayingRef = { current: false };
      let duringParse: boolean | undefined;
      term._onParse(() => { duringParse ??= replayingRef.current; });
      renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", replayingRef }),
      );
      await act(async () => {});
      await act(async () => {});
      expect(duringParse).toBe(true);
      expect(replayingRef.current).toBe(false);
    });

    it("ends the replay when writing it fails", async () => {
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      const replayingRef = { current: false };
      let duringWrite: boolean | undefined;
      term.write = vi.fn(() => {
        duringWrite ??= replayingRef.current;
        throw new Error("write data discarded");
      });
      renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", replayingRef }),
      );
      await act(async () => {});
      expect(duringWrite).toBe(true);
      expect(replayingRef.current).toBe(false);
    });

    // Regression (#16): the replayed bytes are the raw historical PTY stream,
    // queries and all (`\x1b[6n` DSR, `\x1b[c` DA1, colour probes). A fresh
    // xterm answers them, and those answers leave through onData — which this
    // hook wires to the *live* PTY. Wired before the replay has finished
    // parsing, the running process receives replies to questions it asked
    // before the remount, and a shell echoes them as literal junk at the
    // prompt (which then gets persisted and re-answered on the next switch).
    it("does not forward replies the replay parse emits", async () => {
      readReturns(b64.toBase64(new TextEncoder().encode("\x1b[6n")));
      const term = makeFakeTerm();
      // The reply a fresh xterm emits for that replayed DSR, while parsing it.
      term._onParse(() => term._fireData("\x1b[1;1R"));
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockTransport.write).not.toHaveBeenCalledWith("s1", "\x1b[1;1R");

      // The stream is live once connected — a reply to a query *this* process
      // asks still goes through, so the assertion above is ordering, not a
      // dead input path (an input path that dropped replies outright would
      // hang Claude on its startup DSR).
      act(() => { term._fireData("\x1b[24;1R"); });
      expect(mockTransport.write).toHaveBeenCalledWith("s1", "\x1b[24;1R");
    });

    it("replays only the prefix pty_attach reported", async () => {
      // The fake file holds five bytes; the live session's mark is 3, so the
      // replay must be bounded to the prefix the live session already had.
      const stored = new Uint8Array([104, 101, 108, 108, 111]);
      attachResolves(3);
      readReturns(b64.toBase64(stored));
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("scrollback_read", { id: "sb-1", upTo: 3 });
      expect(term.write).toHaveBeenNthCalledWith(1, stored, expect.any(Function));
    });

    // The reattach's own ordering guarantee (superseding #16's "attach only
    // after the replay has parsed"): nothing the live channel carries reaches
    // the terminal before the replayed history has, and nothing is dropped.
    it("holds live chunks until the replay has parsed, then flushes them in order", async () => {
      attachResolves(3);
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      term._holdWrites();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(term.write).toHaveBeenCalledTimes(1); // the replay, still parsing

      const chunk1 = new Uint8Array([1]);
      const chunk2 = new Uint8Array([2]);
      act(() => { capturedDataHandler?.(chunk1); capturedDataHandler?.(chunk2); });
      expect(term.write).toHaveBeenCalledTimes(1); // held, not written out of order

      await act(async () => { term._releaseWrites(); });
      expect(term.write.mock.calls.map((call) => call[0])).toEqual([REPLAY_BYTES, chunk1, chunk2]);
    });

    it("reports a live chunk as parsed only once the terminal has parsed it, also a held one", async () => {
      attachResolves(3);
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      term._holdWrites();
      renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      const heldParsed = vi.fn();
      const liveParsed = vi.fn();
      act(() => { capturedDataHandler?.(BYTES, heldParsed); });
      await act(async () => { term._releaseWrites(); term._holdWrites(); });
      act(() => { capturedDataHandler?.(BYTES, liveParsed); });
      expect(heldParsed).not.toHaveBeenCalled();
      expect(liveParsed).not.toHaveBeenCalled();

      act(() => { term._releaseWrites(); });
      expect(heldParsed).toHaveBeenCalledTimes(1);
      expect(liveParsed).toHaveBeenCalledTimes(1);
    });

    it("handles an exit that arrives during the replay after the held output", async () => {
      attachResolves(3);
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      term._holdWrites();
      const onExit = vi.fn();
      renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onExit }),
      );
      await act(async () => {});
      act(() => { capturedDataHandler?.(BYTES); capturedExitHandler?.("s1", 0); });
      expect(term.writeln).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();

      await act(async () => { term._releaseWrites(); });
      expect(term.write).toHaveBeenLastCalledWith(BYTES, undefined);
      expect(term.writeln.mock.calls).toEqual([["\r\n[process exited with code 0]"]]);
      expect(term.writeln.mock.invocationCallOrder[0]).toBeGreaterThan(term.write.mock.invocationCallOrder[1]);
      expect(onExit).toHaveBeenCalledExactlyOnceWith(0);
    });

    it("drops an exit held during the replay when the pane goes away", async () => {
      attachResolves(3);
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      term._holdWrites();
      const onExit = vi.fn();
      const { unmount } = renderHook(() =>
        usePtySession("s1", { current: term } as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onExit }),
      );
      await act(async () => {});
      act(() => { capturedExitHandler?.("s1", 0); });
      unmount();
      await act(async () => { term._releaseWrites(); });
      expect(term.writeln).not.toHaveBeenCalled();
      expect(onExit).not.toHaveBeenCalled();
    });

    it("does not forward replies the replay parse emits on a reattach", async () => {
      attachResolves(3);
      readReturns(b64.toBase64(new TextEncoder().encode("\x1b[6n")));
      const term = makeFakeTerm();
      term._onParse(() => term._fireData("\x1b[1;1R"));
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockTransport.write).not.toHaveBeenCalledWith("s1", "\x1b[1;1R");

      act(() => { term._fireData("\x1b[24;1R"); });
      expect(mockTransport.write).toHaveBeenCalledWith("s1", "\x1b[24;1R");
    });

    it("falls back to a full replay when attach reports no live session", async () => {
      attachResolves(null);
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});

      const readCall = mockInvoke.mock.calls.find((call) => call[0] === "scrollback_read");
      expect(Object.keys(readCall![1] as object)).toEqual(["id"]); // no upTo at all
      expect(term.write).toHaveBeenNthCalledWith(1, REPLAY_BYTES, expect.any(Function));
      expect(term.write.mock.invocationCallOrder[0]).toBeLessThan(
        mockTransport.start.mock.invocationCallOrder[0],
      );
      expect(mockTransport.start).toHaveBeenCalledTimes(1);
    });

    it("seeds the classifier from the replayed screen on a reattach", async () => {
      vi.useFakeTimers();
      attachResolves(3);
      readReturns(b64.toBase64(new TextEncoder().encode(BLOCKED_FORM)));
      const term = makeFakeTerm();
      term._holdWrites();
      term._onParse(() => term._setScreen(BLOCKED_FORM));
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onEvent }),
      );
      await act(async () => {});
      expect(term.write).toHaveBeenCalledTimes(1); // the replay, still parsing
      expect(capturedDataHandler).toBeDefined(); // attach landed before the replay

      act(() => { capturedDataHandler?.(BYTES); });
      expect(term.write).toHaveBeenCalledTimes(1); // the held chunk has not reached the terminal

      await act(async () => { term._releaseWrites(); });
      expect(onEvent).not.toHaveBeenCalled(); // the classify debounce is still ahead
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).toHaveBeenCalledWith("blocked");
      vi.useRealTimers();
    });

    // The seed tick is the only thing that classifies a restored pane on mount
    // (the replay bypasses onData, so nothing else arms it) — it must still
    // read the replayed screen, and still before any live chunk exists.
    it("seeds the classifier from the replayed screen", async () => {
      vi.useFakeTimers();
      readReturns(b64.toBase64(new TextEncoder().encode(BLOCKED_FORM)));
      const term = makeFakeTerm();
      term._onParse(() => term._setScreen(BLOCKED_FORM));
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onEvent }),
      );
      await act(async () => {});
      expect(capturedDataHandler).toBeDefined(); // connected, yet no live chunk was fired
      expect(onEvent).not.toHaveBeenCalled(); // the classify debounce still ahead

      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).toHaveBeenCalledWith("blocked");
      vi.useRealTimers();
    });

    it("does not write a replay when stored scrollback is empty", async () => {
      readReturns("");
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockInvoke).toHaveBeenCalledWith("scrollback_read", { id: "sb-1" });
      expect(term.write).not.toHaveBeenCalled();
    });

    it("starts the pty normally when scrollback_read rejects (best-effort)", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "scrollback_read"
          ? Promise.reject(new Error("read failed"))
          : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledTimes(1);
      expect(term.write).not.toHaveBeenCalled();
    });

    it("never reads scrollback when scrollbackId is absent", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      const readCalls = mockInvoke.mock.calls.filter((c) => c[0] === "scrollback_read");
      expect(readCalls).toHaveLength(0);
    });

    // Scrollback persistence moved to the Rust reader thread (see pty.rs):
    // it runs regardless of whether a frontend listener is attached, so
    // output survives a pane being backgrounded. The frontend's only
    // remaining responsibility is passing `scrollbackId` through to `start`.

    it("passes scrollbackId through to the Rust start args so the reader thread persists directly", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ scrollbackId: "sb-1" }),
        expect.any(Function),
      );
    });

    it("passes an undefined scrollbackId through untouched when absent", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [] }),
      );
      await act(async () => {});
      expect(mockTransport.start).toHaveBeenCalledWith(
        expect.objectContaining({ scrollbackId: undefined }),
        expect.any(Function),
      );
    });

    it("never calls scrollback_append from the frontend — persistence is Rust-side only", async () => {
      const term = makeFakeTerm();
      const ref = { current: term };
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {});
      act(() => { capturedDataHandler?.(new Uint8Array([0xe2, 0x9d, 0xaf])); });
      act(() => { capturedExitHandler?.(capturedStartId!, 0); });
      const appendCalls = mockInvoke.mock.calls.filter((c) => c[0] === "scrollback_append");
      expect(appendCalls).toHaveLength(0);
    });

    it("does not replay if unmounted before scrollback_read resolves", async () => {
      let resolveRead!: (value: string) => void;
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "scrollback_read"
          ? new Promise<string>((res) => { resolveRead = res; })
          : Promise.resolve(undefined),
      );
      const term = makeFakeTerm();
      const ref = { current: term };
      const { unmount } = renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1" }),
      );
      await act(async () => {}); // read dispatched, still pending
      unmount();
      await act(async () => { resolveRead(REPLAY_B64); });
      expect(term.write).not.toHaveBeenCalled();
    });

    it("re-arms the blocked-fallback after replaying a pane that was left mid-permission-prompt", async () => {
      // The replay bypasses onData, so nothing else would schedule a classify
      // tick on a fresh mount — without one, reclassifyBackstop's mount-local
      // `lastEmitted` never gets seeded to "blocked", and the later transition
      // out of it (once the prompt actually clears) would silently no-op.
      vi.useFakeTimers();
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      term._setScreen(BLOCKED_FORM);
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onEvent }),
      );
      await act(async () => {});
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).toHaveBeenCalledWith("blocked");

      onEvent.mockClear();
      act(() => { term._setScreen(IDLE_COMPOSER); capturedDataHandler?.(BYTES); });
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS + DONE_DEBOUNCE_MS); });
      expect(onEvent).toHaveBeenCalledWith("done");
      vi.useRealTimers();
    });

    it("does not corroborate 'started' from working chrome in a replayed pane's mount-time seed tick", async () => {
      // The mount-time seed tick classifies whatever scrollback replay wrote
      // directly to the terminal (bypassing onData) — that's a snapshot of
      // the screen up to the app's last close, not this fresh process's
      // actual current state. Unlike "blocked" (self-correcting: a later
      // real screen read can still exit it), a false "started" here has no
      // recovery path for a deterministic session, so it must never fire
      // before at least one real byte has arrived from the live process.
      vi.useFakeTimers();
      readReturns(REPLAY_B64);
      const term = makeFakeTerm();
      term._setScreen(WORKING_CHROME);
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onEvent }),
      );
      await act(async () => {});
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).not.toHaveBeenCalledWith("started");

      // Once real output actually arrives, the same screen IS trustworthy.
      act(() => { capturedDataHandler?.(BYTES); });
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).toHaveBeenCalledWith("started");
      vi.useRealTimers();
    });

    it("does not corroborate 'started' from replayed working chrome even when the seed tick races ahead of ensure_status_integration (falls through to the fallback classifier)", async () => {
      // classifyTick dispatches to reclassify() (the always-emitting
      // fallback) instead of reclassifyBackstop() for as long as
      // `deterministic` is still unset — which, over SSH especially,
      // ensure_status_integration can easily still be in flight past the
      // seed tick's debounce window. Both classifiers must refuse an
      // untrusted "working" reading, not just the backstop, or this exact
      // race reopens the "pinned on working forever" failure once
      // `deterministic` later flips true and only the backstop is left.
      vi.useFakeTimers();
      let resolveIntegration: (() => void) | undefined;
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "scrollback_read") return Promise.resolve(REPLAY_B64);
        if (cmd === "ensure_status_integration") {
          return new Promise<void>((resolve) => { resolveIntegration = resolve; });
        }
        return Promise.resolve(undefined);
      });
      const term = makeFakeTerm();
      term._setScreen(WORKING_CHROME);
      const ref = { current: term };
      const onEvent = vi.fn();
      renderHook(() =>
        usePtySession("s1", ref as any, { agentId: "claude", agentSession: true, command: "pwsh", args: [], scrollbackId: "sb-1", onEvent }),
      );
      await act(async () => {});
      // The seed tick fires while ensure_status_integration is still
      // pending — classifyTick routes it to reclassify(), not the backstop.
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).not.toHaveBeenCalledWith("started");

      await act(async () => { resolveIntegration?.(); });
      act(() => { capturedDataHandler?.(BYTES); }); // real output — now trustworthy, and deterministic is set
      act(() => { vi.advanceTimersByTime(CLASSIFY_DEBOUNCE_MS); });
      expect(onEvent).toHaveBeenCalledWith("started");
      vi.useRealTimers();
    });
  });
});
