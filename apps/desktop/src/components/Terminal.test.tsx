import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRef } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { Terminal, type TerminalHandle } from "./Terminal";
import { RendererPool } from "@/lib/rendererPool";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { SessionEvent } from "@/lib/sessionStatus";
import { useSettings } from "@/store/settings";
import { focusActivePane } from "@/lib/paneFocusRegistry";

type PtyOpts = {
  onFirstOutput?: () => void;
  onExit?: (code: number) => void;
  onEvent?: (event: SessionEvent) => void;
  replayingRef: { current: boolean };
};

const h = vi.hoisted(() => {
  const state = {
    oscCallback: null as null | ((data: string) => boolean),
    oscDispose: vi.fn(),
    writeText: vi.fn(),
    toast: vi.fn(),
    fit: vi.fn(),
    refresh: vi.fn(),
    attachWebglRenderer: vi.fn((_term: unknown) => null as null | { dispose: () => void; onContextLoss: (cb: () => void) => void }),
    xtermInstance: null as null | { options: Record<string, unknown>; cols: number; rows: number },
    ptyOpts: null as null | PtyOpts,
    getLine: vi.fn((_i: number) => null as null | { translateToString: () => string; isWrapped: boolean }),
    linkProviderDispose: vi.fn(),
    provideLinks: null as null | ((y: number, cb: (links: unknown[]) => void) => void),
    resizeCallback: null as null | (() => void),
    customKeyEventHandler: null as null | ((e: KeyboardEvent) => boolean),
    focus: vi.fn(),
    input: vi.fn(),
    scrollToBottom: vi.fn(),
    termRows: 24,
    termCols: 80,
    usePtySession: vi.fn((_id: string, _ref: unknown, opts: PtyOpts) => {
      state.ptyOpts = opts;
    }),
    tauriResize: vi.fn(),
    tauriKill: vi.fn(),
    readText: vi.fn(),
    readImage: vi.fn(),
    paste: vi.fn(),
    selectAll: vi.fn(),
    clear: vi.fn(),
    selection: "",
    selectionCallback: null as null | (() => void),
    findNext: vi.fn(),
    findPrevious: vi.fn(),
    clearDecorations: vi.fn(),
    searchResultsCallback: null as null | ((r: { resultIndex: number; resultCount: number }) => void),
  };
  return state;
});

vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    constructor(options?: Record<string, unknown>) {
      if (options) this.options = { ...options };
      h.xtermInstance = this;
    }
    parser = {
      registerOscHandler: (_code: number, cb: (data: string) => boolean) => {
        h.oscCallback = cb;
        return { dispose: h.oscDispose };
      },
    };
    unicode = { activeVersion: "" };
    buffer = { active: { length: 0, baseY: 0, cursorY: 0, viewportY: 0, getLine: (i: number) => h.getLine(i) } };
    options = {} as Record<string, unknown>;
    rows = h.termRows;
    cols = h.termCols;
    registerLinkProvider(provider: { provideLinks: (y: number, cb: (links: unknown[]) => void) => void }) {
      h.provideLinks = provider.provideLinks;
      return { dispose: h.linkProviderDispose };
    }
    loadAddon() {}
    open() {}
    focus() { h.focus(); }
    select() {}
    clearSelection() {}
    registerMarker(offset: number) { return { line: offset, dispose() {} }; }
    scrollLines() {}
    getSelection() { return h.selection; }
    hasSelection() { return h.selection !== ""; }
    onSelectionChange(cb: () => void) {
      h.selectionCallback = cb;
      return { dispose: () => {} };
    }
    selectAll() { h.selectAll(); }
    clear() { h.clear(); }
    paste(text: string) { h.paste(text); }
    attachCustomKeyEventHandler(fn: (e: KeyboardEvent) => boolean) { h.customKeyEventHandler = fn; }
    input(text: string) { h.input(text); }
    refresh(start: number, end: number) { h.refresh(start, end); }
    scrollToBottom() { h.scrollToBottom(); }
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() { h.fit(); } } }));
vi.mock("@xterm/addon-search", () => ({
  SearchAddon: class {
    clearDecorations() { h.clearDecorations(); }
    findNext(...args: unknown[]) { h.findNext(...args); }
    findPrevious(...args: unknown[]) { h.findPrevious(...args); }
    onDidChangeResults(cb: (r: { resultIndex: number; resultCount: number }) => void) {
      h.searchResultsCallback = cb;
      return { dispose: () => {} };
    }
  },
}));
vi.mock("@xterm/addon-unicode-graphemes", () => ({ UnicodeGraphemesAddon: class {} }));
vi.mock("@/lib/webglRenderer", () => ({ attachWebglRenderer: h.attachWebglRenderer }));
vi.mock("@/lib/usePtySession", () => ({
  usePtySession: h.usePtySession,
}));
vi.mock("@/lib/SessionManager", () => ({
  default: { resize: h.tauriResize, kill: h.tauriKill },
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  writeText: h.writeText,
  readText: h.readText,
  readImage: h.readImage,
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/lib/windowsPty", () => ({
  detectWindowsPty: () => Promise.resolve({ backend: "conpty", buildNumber: 22000 }),
}));

class FakeResizeObserver {
  constructor(callback: () => void) {
    h.resizeCallback = callback;
  }
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

const baseProps = {
  sessionId: "s1",
  ptyId: "s1:0",
  kind: "terminal" as const,
  command: "claude",
  args: [] as string[],
  agentId: "claude" as const,
  visible: true,
};

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  h.oscCallback = null;
  h.oscDispose.mockReset();
  h.writeText.mockReset();
  h.toast.mockReset();
  h.fit.mockReset();
  h.refresh.mockReset();
  h.attachWebglRenderer.mockReset();
  h.attachWebglRenderer.mockReturnValue(null);
  h.xtermInstance = null;
  h.ptyOpts = null;
  h.usePtySession.mockClear();
  h.scrollToBottom.mockReset();
  h.getLine.mockReset();
  h.getLine.mockReturnValue(null);
  h.linkProviderDispose.mockReset();
  h.provideLinks = null;
  h.resizeCallback = null;
  h.customKeyEventHandler = null;
  h.focus.mockReset();
  h.input.mockReset();
  h.termRows = 24;
  h.termCols = 80;
  h.tauriResize.mockReset();
  h.readText.mockReset();
  h.readImage.mockReset();
  h.paste.mockReset();
  h.selectAll.mockReset();
  h.clear.mockReset();
  h.selection = "";
  h.selectionCallback = null;
  h.findNext.mockReset();
  h.findPrevious.mockReset();
  h.clearDecorations.mockReset();
  h.searchResultsCallback = null;
  vi.mocked(openUrl).mockReset();
});

describe("Terminal OSC 52 handler wiring", () => {
  it("writes to the clipboard and toasts after the write resolves", async () => {
    let resolveWrite!: () => void;
    h.writeText.mockReturnValue(new Promise<void>((r) => { resolveWrite = r; }));

    render(<Terminal {...baseProps} />);
    expect(h.oscCallback).not.toBeNull();

    expect(h.oscCallback!("c;aGVsbG8=")).toBe(true);
    expect(h.writeText).toHaveBeenCalledWith("hello");
    expect(h.toast).not.toHaveBeenCalled();

    resolveWrite();
    await flush();
    expect(h.toast).toHaveBeenCalledWith("Copied 5 characters to clipboard: hello");
  });

  it("does not write or toast for a query or malformed payload", async () => {
    h.writeText.mockResolvedValue(undefined);
    render(<Terminal {...baseProps} />);

    expect(h.oscCallback!("c;?")).toBe(true);
    expect(h.oscCallback!("c;not-valid-base64!!!")).toBe(true);
    await flush();

    expect(h.writeText).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("does not write while recorded output is replayed", async () => {
    h.writeText.mockResolvedValue(undefined);
    render(<Terminal {...baseProps} />);
    const { replayingRef } = h.usePtySession.mock.lastCall![2];

    replayingRef.current = true;
    expect(h.oscCallback!("c;aGVsbG8=")).toBe(true);
    await flush();
    expect(h.writeText).not.toHaveBeenCalled();

    replayingRef.current = false;
    h.oscCallback!("c;aGVsbG8=");
    expect(h.writeText).toHaveBeenCalledWith("hello");
  });

  it("closes the context menu when the pane goes out of view", async () => {
    const { container, rerender } = render(<Terminal {...baseProps} visible />);
    fireEvent.contextMenu(container.querySelector("[data-slot=context-menu-trigger]")!);
    await screen.findByRole("menu");
    rerender(<Terminal {...baseProps} visible={false} />);
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("does not write while the pane is hidden", async () => {
    h.writeText.mockResolvedValue(undefined);
    const { rerender } = render(<Terminal {...baseProps} visible />);
    rerender(<Terminal {...baseProps} visible={false} />);

    expect(h.oscCallback!("c;aGVsbG8=")).toBe(true);
    await flush();
    expect(h.writeText).not.toHaveBeenCalled();

    rerender(<Terminal {...baseProps} visible />);
    h.oscCallback!("c;aGVsbG8=");
    expect(h.writeText).toHaveBeenCalledWith("hello");
  });

  it("swallows a clipboard write rejection without toasting", async () => {
    h.writeText.mockRejectedValue(new Error("clipboard unavailable"));
    render(<Terminal {...baseProps} />);

    expect(h.oscCallback!("c;aGVsbG8=")).toBe(true);
    expect(h.writeText).toHaveBeenCalledWith("hello");

    await flush();
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("disposes the OSC handler on unmount", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    unmount();
    expect(h.oscDispose).toHaveBeenCalled();
  });
});

describe("Terminal web font race", () => {
  let resolveFontsReady!: () => void;
  let originalFonts: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready: new Promise<void>((r) => { resolveFontsReady = r; }) },
    });
  });

  afterEach(() => {
    if (originalFonts) {
      Object.defineProperty(document, "fonts", originalFonts);
    } else {
      delete (document as unknown as { fonts?: unknown }).fonts;
    }
  });

  it("re-measures the character grid once the web font finishes loading", async () => {
    render(<Terminal {...baseProps} />);
    expect(h.fit).toHaveBeenCalledTimes(1);

    const originalFamily = h.xtermInstance!.options.fontFamily;

    resolveFontsReady();
    await flush();

    // Fallback-font metrics must not survive the swap: fit() should run
    // again once the real font is confirmed loaded.
    expect(h.fit).toHaveBeenCalledTimes(2);

    // The toggle blanks fontFamily to force a real change, then must put the
    // original family back — it must not leave the terminal on "".
    expect(h.xtermInstance!.options.fontFamily).toBe(originalFamily);
    expect(h.xtermInstance!.options.fontFamily).not.toBe("");
  });

  it("syncs the PTY to the post-font-load grid size — the refit alone never reaches the running process", async () => {
    render(<Terminal {...baseProps} />);

    h.xtermInstance!.rows = 31;
    h.xtermInstance!.cols = 92;
    resolveFontsReady();
    await flush();

    expect(h.tauriResize).toHaveBeenCalledWith(baseProps.ptyId, 31, 92);
  });

  it("re-checks pane size once the web font finishes loading", async () => {
    h.termCols = 20;
    const { queryByText } = render(<Terminal {...baseProps} />);
    expect(queryByText(/too small to render/i)).toBeInTheDocument();

    h.xtermInstance!.cols = 80;
    resolveFontsReady();
    await flush();

    expect(queryByText(/too small to render/i)).not.toBeInTheDocument();
  });

  it("does not refit when the terminal is torn down before the font loads", async () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    expect(h.fit).toHaveBeenCalledTimes(1);

    // User switches/closes the session before the web font resolves: the
    // stale-terminal guard must keep the pending fonts.ready callback from
    // toggling and refitting a disposed terminal instance.
    unmount();

    resolveFontsReady();
    await flush();

    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("swallows a rejected fonts.ready promise without refitting", async () => {
    let rejectFontsReady!: (reason?: unknown) => void;
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        ready: new Promise<void>((_, reject) => { rejectFontsReady = reject; }),
      },
    });

    render(<Terminal {...baseProps} />);
    expect(h.fit).toHaveBeenCalledTimes(1);

    // The .catch(() => {}) must absorb the rejection: no unhandled rejection
    // crashes the test, and the toggle-and-refit body never runs.
    rejectFontsReady(new Error("font loading failed"));
    await flush();

    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("mounts without throwing when document.fonts is absent", async () => {
    delete (document as unknown as { fonts?: unknown }).fonts;

    expect(() => render(<Terminal {...baseProps} />)).not.toThrow();
    await flush();

    // The `?.` short-circuit skips the fonts.ready wait entirely, so only the
    // synchronous mount fit() ever runs — no refit.
    expect(h.fit).toHaveBeenCalledTimes(1);
  });
});

describe("Terminal connecting placeholder + onExit contract", () => {
  const remoteProps = { ...baseProps, remoteHost: "myhost" };

  it("renders the connecting placeholder for a remote session", () => {
    const { getByText } = render(<Terminal {...remoteProps} />);
    expect(getByText(/Connecting to myhost/i)).toBeInTheDocument();
  });

  it("clears the placeholder on first output", () => {
    const { queryByText } = render(<Terminal {...remoteProps} />);
    expect(queryByText(/Connecting to myhost/i)).toBeInTheDocument();
    act(() => { h.ptyOpts!.onFirstOutput?.(); });
    expect(queryByText(/Connecting to myhost/i)).not.toBeInTheDocument();
  });

  it("clears the placeholder on exit", () => {
    const { queryByText } = render(<Terminal {...remoteProps} />);
    expect(queryByText(/Connecting to myhost/i)).toBeInTheDocument();
    act(() => { h.ptyOpts!.onExit?.(0); });
    expect(queryByText(/Connecting to myhost/i)).not.toBeInTheDocument();
  });

  it("kills the pty when the connecting placeholder is cancelled", () => {
    const { getByRole } = render(<Terminal {...remoteProps} />);
    fireEvent.click(getByRole("button", { name: "Cancel" }));
    expect(h.tauriKill).toHaveBeenCalledWith(remoteProps.ptyId);
  });

  it("never shows the placeholder for a local session", () => {
    const { queryByText } = render(<Terminal {...baseProps} />);
    expect(queryByText(/Connecting to/i)).not.toBeInTheDocument();
  });

  it("calls onExit with the exit code and elapsed ms measured from mount", () => {
    vi.useFakeTimers();
    try {
      const onExit = vi.fn();
      render(<Terminal {...baseProps} onExit={onExit} />);
      vi.advanceTimersByTime(5_000);
      act(() => { h.ptyOpts!.onExit?.(3); });
      expect(onExit).toHaveBeenCalledTimes(1);
      const [code, elapsedMs] = onExit.mock.calls[0];
      expect(code).toBe(3);
      expect(typeof elapsedMs).toBe("number");
      expect(elapsedMs).toBe(5_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Terminal small pane label and cover", () => {
  const cover = () => screen.queryByText(/too small to render/i);
  const label = () => screen.queryByText(/^\d+×\d+$/);

  it.each([
    [60, 20, null, false],
    [59, 20, "59×20", false],
    [60, 19, "60×19", false],
    [30, 8, "30×8", false],
    [29, 20, null, true],
    [80, 7, null, true],
  ])("at %i×%i shows the label %s and the cover: %s", (cols, rows, text, covered) => {
    h.termCols = cols;
    h.termRows = rows;
    render(<Terminal {...baseProps} />);
    expect(label()?.textContent ?? null).toBe(text);
    expect(cover() !== null).toBe(covered);
  });

  it("follows a resize and clears once the pane grows back", () => {
    vi.useFakeTimers();
    try {
      h.termCols = 20;
      render(<Terminal {...baseProps} />);
      expect(cover()).toBeInTheDocument();

      const resizeTo = (cols: number) => {
        h.xtermInstance!.cols = cols;
        act(() => { h.resizeCallback!(); });
        act(() => { vi.advanceTimersByTime(32); });
      };
      resizeTo(40);
      expect(cover()).not.toBeInTheDocument();
      expect(label()).toHaveTextContent("40×24");
      resizeTo(80);
      expect(label()).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows neither for log/script panes even at a tiny grid size", () => {
    h.termCols = 20;
    h.termRows = 5;
    for (const kind of ["log", "script"] as const) {
      const { unmount } = render(<Terminal {...baseProps} kind={kind} />);
      expect(cover()).not.toBeInTheDocument();
      expect(label()).not.toBeInTheDocument();
      unmount();
    }
  });

  it.each([20, 40])("shows neither at %i columns while the remote connecting placeholder is up", (cols) => {
    h.termCols = cols;
    render(<Terminal {...baseProps} remoteHost="myhost" />);
    expect(screen.getByText(/Connecting to myhost/i)).toBeInTheDocument();
    expect(cover()).not.toBeInTheDocument();
    expect(label()).not.toBeInTheDocument();
  });

  it("gives way to the find bar, which uses the same corner", () => {
    h.termCols = 40;
    render(<Terminal {...baseProps} />);
    pressKey({ ctrlKey: true, shiftKey: true, key: "F" });
    expect(label()).not.toBeInTheDocument();
  });
});

describe("Terminal usePtySession wiring", () => {
  it("passes agentSession: true only when kind is agent", () => {
    render(<Terminal {...baseProps} kind="agent" />);
    expect(h.usePtySession).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ agentSession: true }));
  });

  it("passes agentSession: false for a terminal kind", () => {
    render(<Terminal {...baseProps} kind="terminal" />);
    expect(h.usePtySession).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ agentSession: false }));
  });

  it("forwards agentSessionStarted to usePtySession", () => {
    render(<Terminal {...baseProps} agentSessionStarted={true} />);
    expect(h.usePtySession).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ agentSessionStarted: true }));
  });
});

describe("Terminal log pane is view-only", () => {
  it("disables stdin for a log pane", () => {
    render(<Terminal {...baseProps} kind="log" />);
    expect(h.xtermInstance!.options.disableStdin).toBe(true);
  });

  it("still spawns its own PTY for a log pane", () => {
    render(<Terminal {...baseProps} kind="log" />);
    expect(h.usePtySession).toHaveBeenCalled();
  });
});

describe("Terminal onFirstSubmit prop", () => {
  it("invokes onFirstSubmit once a turn completes after a submission (submitted -> done)", () => {
    const onFirstSubmit = vi.fn();
    render(<Terminal {...baseProps} onFirstSubmit={onFirstSubmit} />);
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    expect(onFirstSubmit).not.toHaveBeenCalled();
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    expect(onFirstSubmit).toHaveBeenCalledTimes(1);
  });

  it("invokes onFirstSubmit on a turn that ends blocked (submitted -> blocked)", () => {
    const onFirstSubmit = vi.fn();
    render(<Terminal {...baseProps} onFirstSubmit={onFirstSubmit} />);
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    expect(onFirstSubmit).toHaveBeenCalledTimes(1);
  });

  it("does not invoke onFirstSubmit for 'submitted' alone (no completed turn yet)", () => {
    const onFirstSubmit = vi.fn();
    render(<Terminal {...baseProps} onFirstSubmit={onFirstSubmit} />);
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    expect(onFirstSubmit).not.toHaveBeenCalled();
  });

  it("does not invoke onFirstSubmit for 'done'/'blocked' with no prior 'submitted'", () => {
    const onFirstSubmit = vi.fn();
    render(<Terminal {...baseProps} onFirstSubmit={onFirstSubmit} />);
    act(() => { h.ptyOpts!.onEvent?.("started"); });
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    expect(onFirstSubmit).not.toHaveBeenCalled();
  });

  it("invokes onFirstSubmit only once even across further submitted/done cycles", () => {
    const onFirstSubmit = vi.fn();
    render(<Terminal {...baseProps} onFirstSubmit={onFirstSubmit} />);
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    expect(onFirstSubmit).toHaveBeenCalledTimes(1);
  });

  it("still forwards every event to the onEvent prop unchanged", () => {
    const onEvent = vi.fn();
    render(<Terminal {...baseProps} onEvent={onEvent} />);
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    expect(onEvent).toHaveBeenNthCalledWith(1, "submitted");
    expect(onEvent).toHaveBeenNthCalledWith(2, "done");
  });

  it("does not throw when onFirstSubmit is not provided", () => {
    render(<Terminal {...baseProps} />);
    expect(() => act(() => {
      h.ptyOpts!.onEvent?.("submitted");
      h.ptyOpts!.onEvent?.("done");
    })).not.toThrow();
  });
});

describe("Terminal re-pins scroll to bottom on 'blocked'", () => {
  it("re-pins the terminal viewport to bottom when a pane enters 'blocked'", () => {
    render(<Terminal {...baseProps} />);
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    expect(h.scrollToBottom).toHaveBeenCalledTimes(1);
  });

  it("does not re-pin the viewport for non-blocked events", () => {
    render(<Terminal {...baseProps} />);
    act(() => { h.ptyOpts!.onEvent?.("submitted"); });
    act(() => { h.ptyOpts!.onEvent?.("started"); });
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    expect(h.scrollToBottom).not.toHaveBeenCalled();
  });

  it("does not re-pin again for a repeated 'blocked' event while already blocked", () => {
    // The hook-delivered event path isn't deduplicated against repeats — a
    // pane that is already blocked can receive another "blocked" event (a
    // repeated notification, or hook/classify corroboration). Re-pinning on
    // every one of those would yank a reading human back down mid-read.
    render(<Terminal {...baseProps} />);
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    expect(h.scrollToBottom).toHaveBeenCalledTimes(1);
  });

  it("re-pins again on a fresh transition into 'blocked' after leaving it", () => {
    render(<Terminal {...baseProps} />);
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    act(() => { h.ptyOpts!.onEvent?.("done"); });
    act(() => { h.ptyOpts!.onEvent?.("blocked"); });
    expect(h.scrollToBottom).toHaveBeenCalledTimes(2);
  });
});

describe("Terminal resize-driven fit() throttling", () => {
  let rafCallbacks: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let originalRaf: typeof requestAnimationFrame;
  let originalCaf: typeof cancelAnimationFrame;

  beforeEach(() => {
    vi.useFakeTimers();
    rafCallbacks = new Map();
    nextRafId = 1;
    originalRaf = window.requestAnimationFrame;
    originalCaf = window.cancelAnimationFrame;
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    };
    window.cancelAnimationFrame = (id: number) => { rafCallbacks.delete(id); };
  });

  afterEach(() => {
    window.requestAnimationFrame = originalRaf;
    window.cancelAnimationFrame = originalCaf;
    vi.useRealTimers();
  });

  const runPendingFrame = () => {
    const entries = [...rafCallbacks.entries()];
    rafCallbacks.clear();
    for (const [, cb] of entries) cb(0);
  };

  it("coalesces multiple resize events within a frame into a single fit() call", () => {
    render(<Terminal {...baseProps} />);
    h.fit.mockClear();

    h.resizeCallback!();
    h.resizeCallback!();
    h.resizeCallback!();
    expect(h.fit).not.toHaveBeenCalled();

    runPendingFrame();
    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("does not fit while the pane has no layout box", () => {
    const checkVisibility = vi.fn(() => false);
    Object.defineProperty(HTMLElement.prototype, "checkVisibility", { configurable: true, value: checkVisibility });
    try {
      render(<Terminal {...baseProps} />);
      h.resizeCallback!();
      runPendingFrame();
      expect(h.fit).not.toHaveBeenCalled();

      checkVisibility.mockReturnValue(true);
      h.resizeCallback!();
      runPendingFrame();
      expect(h.fit).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "checkVisibility");
    }
  });

  it("schedules a new frame for the next batch of resize events after one runs", () => {
    render(<Terminal {...baseProps} />);
    h.fit.mockClear();

    h.resizeCallback!();
    runPendingFrame();
    expect(h.fit).toHaveBeenCalledTimes(1);

    h.resizeCallback!();
    h.resizeCallback!();
    runPendingFrame();
    expect(h.fit).toHaveBeenCalledTimes(2);
  });

  it("cancels a pending frame on unmount so fit() never runs on a disposed terminal", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    h.fit.mockClear();

    h.resizeCallback!();
    unmount();
    runPendingFrame();
    vi.advanceTimersByTime(32);

    expect(h.fit).not.toHaveBeenCalled();
  });

  it("falls back to a timer-driven fit() if rAF never fires (e.g. stalled during a live OS resize drag)", () => {
    render(<Terminal {...baseProps} />);
    h.fit.mockClear();

    h.resizeCallback!();
    // rAF is deliberately never run here — only the timer fallback advances.
    vi.advanceTimersByTime(32);

    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("clears the pending timer fallback once rAF runs, avoiding a duplicate fit()", () => {
    render(<Terminal {...baseProps} />);
    h.fit.mockClear();

    h.resizeCallback!();
    runPendingFrame();
    expect(h.fit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(32);
    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("cancels the pending timer fallback on unmount", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    h.fit.mockClear();

    h.resizeCallback!();
    unmount();
    vi.advanceTimersByTime(32);

    expect(h.fit).not.toHaveBeenCalled();
  });
});

describe("Terminal WebGL renderer attach repaint", () => {
  it("forces a full repaint once the WebGL renderer actually attaches", () => {
    const addon = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addon);

    render(<Terminal {...baseProps} rendererPool={new RendererPool(16)} />);

    expect(h.attachWebglRenderer).toHaveBeenCalledTimes(1);
    expect(h.refresh).toHaveBeenCalledWith(0, 23); // mock Terminal.rows = 24
  });

  it("does not repaint when the WebGL addon fails to attach", () => {
    h.attachWebglRenderer.mockReturnValueOnce(null);

    render(<Terminal {...baseProps} rendererPool={new RendererPool(16)} />);

    expect(h.refresh).not.toHaveBeenCalled();
  });
});

describe("Terminal fallback renderer indicator (#495)", () => {
  it("shows no indicator once the WebGL renderer attaches", () => {
    const addon = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addon);

    const { queryByLabelText } = render(<Terminal {...baseProps} rendererPool={new RendererPool(16)} />);

    expect(h.attachWebglRenderer).toHaveBeenCalledTimes(1);
    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();
  });

  it("shows the indicator when the WebGL addon fails to attach on a visible pane", () => {
    h.attachWebglRenderer.mockReturnValueOnce(null);

    const { queryByLabelText } = render(
      <Terminal {...baseProps} visible rendererPool={new RendererPool(16)} />,
    );

    expect(queryByLabelText(/fallback/i)).toBeInTheDocument();
  });

  it("renders the indicator as a neutral, hoverable dot rather than the amber needs-you colour", () => {
    h.attachWebglRenderer.mockReturnValueOnce(null);

    const { getByLabelText } = render(
      <Terminal {...baseProps} visible rendererPool={new RendererPool(16)} />,
    );

    const dot = getByLabelText(/fallback/i);
    expect(dot.dataset.tone).toBe("muted");
    expect(dot).toHaveClass("pointer-events-auto");
    expect(dot).toHaveAttribute("title", expect.stringMatching(/WebGL/));
  });

  it("hides the indicator on a hidden pane even when it has no WebGL context", () => {
    h.attachWebglRenderer.mockReturnValueOnce(null);

    const { queryByLabelText } = render(
      <Terminal {...baseProps} visible={false} rendererPool={new RendererPool(16)} />,
    );

    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();
  });

  it("shows the indicator once the pool evicts this pane's WebGL context past the cap", () => {
    const addon = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addon);
    const pool = new RendererPool(1);

    const { queryByLabelText } = render(<Terminal {...baseProps} rendererPool={pool} />);
    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();

    pool.register("other-pane", { onAcquire: () => {}, onEvict: () => {} });
    act(() => { pool.acquire("other-pane"); });

    expect(queryByLabelText(/fallback/i)).toBeInTheDocument();
  });

  it("shows the indicator on GPU context loss", () => {
    let contextLossCb: (() => void) | null = null;
    const addon = {
      dispose: vi.fn(),
      onContextLoss: vi.fn((cb: () => void) => { contextLossCb = cb; }),
    };
    h.attachWebglRenderer.mockReturnValueOnce(addon);

    const { queryByLabelText } = render(<Terminal {...baseProps} rendererPool={new RendererPool(16)} />);
    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();

    act(() => { contextLossCb!(); });

    expect(queryByLabelText(/fallback/i)).toBeInTheDocument();
  });

  it("clears the indicator once a later acquire successfully re-attaches WebGL", () => {
    const addonBeforeEviction = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addonBeforeEviction);
    const pool = new RendererPool(1);

    const { queryByLabelText } = render(<Terminal {...baseProps} rendererPool={pool} />);
    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();

    pool.register("other-pane", { onAcquire: () => {}, onEvict: () => {} });
    act(() => { pool.acquire("other-pane"); });
    expect(queryByLabelText(/fallback/i)).toBeInTheDocument();

    const addonAfterReacquire = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addonAfterReacquire);
    act(() => { pool.release("other-pane"); });

    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();
  });

  it("resets the flag on hide so a later show reflects the fresh attach, not the eviction the hide itself caused", () => {
    const addonBeforeHide = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addonBeforeHide);
    const pool = new RendererPool(16);

    const { queryByLabelText, rerender } = render(<Terminal {...baseProps} rendererPool={pool} />);
    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();

    rerender(<Terminal {...baseProps} visible={false} rendererPool={pool} />);

    const addonAfterShow = { dispose: vi.fn(), onContextLoss: vi.fn() };
    h.attachWebglRenderer.mockReturnValueOnce(addonAfterShow);
    rerender(<Terminal {...baseProps} visible rendererPool={pool} />);

    expect(queryByLabelText(/fallback/i)).not.toBeInTheDocument();
  });
});

describe("Terminal insertText imperative handle", () => {
  it("focuses the terminal and forwards the text via xterm's input()", () => {
    const ref = createRef<TerminalHandle>();
    render(<Terminal {...baseProps} ref={ref} />);

    ref.current!.insertText("/home/user/project/file.txt");

    expect(h.focus).toHaveBeenCalledOnce();
    expect(h.input).toHaveBeenCalledWith("/home/user/project/file.txt");
  });

  it("does nothing once the terminal is disposed", () => {
    const ref = createRef<TerminalHandle>();
    const { unmount } = render(<Terminal {...baseProps} ref={ref} />);
    const handle = ref.current!;
    unmount();

    expect(() => handle.insertText("/tmp/foo")).not.toThrow();
    expect(h.input).not.toHaveBeenCalled();
  });
});

describe("Terminal insert-text window event", () => {
  it("focuses the terminal and forwards the event's text via xterm's input()", () => {
    render(<Terminal {...baseProps} />);

    act(() => {
      window.dispatchEvent(new CustomEvent("insert-text:s1", { detail: "'/home/user/project/file.txt'" }));
    });

    expect(h.focus).toHaveBeenCalledOnce();
    expect(h.input).toHaveBeenCalledWith("'/home/user/project/file.txt'");
  });

  it("ignores an empty detail", () => {
    render(<Terminal {...baseProps} />);

    act(() => {
      window.dispatchEvent(new CustomEvent("insert-text:s1", { detail: "" }));
    });

    expect(h.input).not.toHaveBeenCalled();
  });

  it("ignores the event once unmounted", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    unmount();

    act(() => {
      window.dispatchEvent(new CustomEvent("insert-text:s1", { detail: "/tmp/foo" }));
    });

    expect(h.input).not.toHaveBeenCalled();
  });
});

describe("Terminal pane focus registry", () => {
  it("registers a focus handler that focuses xterm and touches the renderer pool", () => {
    const pool = new RendererPool(16);
    const touchSpy = vi.spyOn(pool, "touch");
    render(<Terminal {...baseProps} rendererPool={pool} />);

    focusActivePane("s1");

    expect(h.focus).toHaveBeenCalledOnce();
    expect(touchSpy).toHaveBeenCalledWith("s1:0");
  });

  it("unregisters its handler on unmount, so focusActivePane falls back instead", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    unmount();

    focusActivePane("s1");

    expect(h.focus).not.toHaveBeenCalled();
  });
});

describe("Terminal link provider wiring", () => {
  it("registers a link provider on mount", () => {
    render(<Terminal {...baseProps} />);
    expect(h.provideLinks).not.toBeNull();
  });

  it("disposes the link provider on unmount", () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    unmount();
    expect(h.linkProviderDispose).toHaveBeenCalled();
  });

  it("detects a URL hard-wrapped across two rows with no isWrapped flag and opens it on activate", () => {
    // Mirrors Claude Code hard-wrapping a long URL to the pane width with real
    // newlines: xterm's own isWrapped autowrap flag is never set, so the link
    // provider must join the rows itself (see terminalLinks.ts).
    const fullUrl = `https://example.com/${"a".repeat(90)}`;
    const row0 = fullUrl.slice(0, 80); // fills all 80 cols
    const row1 = fullUrl.slice(80);

    h.getLine.mockImplementation((i: number) => {
      if (i === 0) return { translateToString: () => row0, isWrapped: false };
      if (i === 1) return { translateToString: () => row1, isWrapped: false };
      return null;
    });

    render(<Terminal {...baseProps} />);

    const callback = vi.fn();
    h.provideLinks!(2, callback);

    expect(callback).toHaveBeenCalledTimes(1);
    const links = callback.mock.calls[0][0] as Array<{ text: string; activate: (e: MouseEvent) => void }>;
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe(fullUrl);

    links[0].activate({ ctrlKey: true, metaKey: false } as MouseEvent);
    expect(openUrl).toHaveBeenCalledWith(fullUrl);
  });

  type Link = {
    activate: (e: MouseEvent) => void;
    hover: (e: MouseEvent) => void;
    leave: () => void;
  };

  function provideSingleLink(): Link {
    h.getLine.mockImplementation((i: number) =>
      i === 0 ? { translateToString: () => "see https://example.com now", isWrapped: false } : null,
    );
    const callback = vi.fn();
    h.provideLinks!(1, callback);
    return (callback.mock.calls[0][0] as Link[])[0];
  }

  it("does not open a link on a plain click", () => {
    render(<Terminal {...baseProps} />);
    provideSingleLink().activate({ ctrlKey: false, metaKey: false } as MouseEvent);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("shows the URL and the Ctrl+click hint while hovering a link, and hides it on leave", () => {
    render(<Terminal {...baseProps} />);
    const link = provideSingleLink();

    act(() => link.hover({ clientX: 10, clientY: 20 } as MouseEvent));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("https://example.com");
    expect(tooltip).toHaveTextContent("Ctrl+click to open");

    act(() => link.leave());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("anchors the tooltip by its left edge on the left half and by its right edge on the right half", () => {
    render(<Terminal {...baseProps} />);
    vi.spyOn(screen.getByRole("application"), "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 400, height: 200,
    } as DOMRect);
    const link = provideSingleLink();

    act(() => link.hover({ clientX: 100, clientY: 20 } as MouseEvent));
    expect(screen.getByRole("tooltip").style.left).toBe("100px");
    expect(screen.getByRole("tooltip").style.right).toBe("");

    act(() => link.hover({ clientX: 350, clientY: 20 } as MouseEvent));
    expect(screen.getByRole("tooltip").style.right).toBe("50px");
    expect(screen.getByRole("tooltip").style.left).toBe("");
  });

  it("opens the tooltip away from the nearest horizontal edge, so the pane does not clip it", () => {
    render(<Terminal {...baseProps} />);
    vi.spyOn(screen.getByRole("application"), "getBoundingClientRect").mockReturnValue({
      left: 0, top: 0, width: 400, height: 200,
    } as DOMRect);
    const link = provideSingleLink();

    act(() => link.hover({ clientX: 100, clientY: 20 } as MouseEvent));
    expect(screen.getByRole("tooltip").style.top).toBe("36px");
    expect(screen.getByRole("tooltip").style.bottom).toBe("");

    act(() => link.hover({ clientX: 100, clientY: 190 } as MouseEvent));
    expect(screen.getByRole("tooltip").style.bottom).toBe("26px");
    expect(screen.getByRole("tooltip").style.top).toBe("");
  });

  it("shortens only the part of a long address that follows its host", () => {
    render(<Terminal {...baseProps} />);
    const host = `https://${"sub.".repeat(50)}example.com`;
    const path = `/${"a".repeat(500)}`;
    const linkHandler = h.xtermInstance!.options.linkHandler as { hover: (e: MouseEvent, uri: string) => void };

    act(() => linkHandler.hover({ clientX: 10, clientY: 20 } as MouseEvent, host + path));
    expect(screen.getByText(host).className).not.toMatch(/line-clamp|truncate/);
    expect(screen.getByText(path)).toHaveClass("line-clamp-4");
  });

  it("shows the host a plain-text link goes to, whole and on its own", () => {
    render(<Terminal {...baseProps} />);
    const host = `https://${"sub.".repeat(20)}example.com`;
    const text = `${host.replace("https://", "https://user@")}/path`;
    h.getLine.mockImplementation((i: number) => (i === 0 ? { translateToString: () => text, isWrapped: false } : null));
    const callback = vi.fn();
    h.provideLinks!(1, callback);
    act(() => (callback.mock.calls[0][0] as Link[])[0].hover({ clientX: 10, clientY: 20 } as MouseEvent));
    expect(screen.getByText(host).className).not.toMatch(/line-clamp|truncate/);
    expect(screen.getByText("/path")).toBeInTheDocument();
  });

  it("shows a file reference as it is written", () => {
    h.getLine.mockImplementation((i: number) =>
      i === 0 ? { translateToString: () => "see src/a.ts:42 now", isWrapped: false } : null,
    );
    render(<Terminal {...baseProps} workspaceId="w1" cwd="/repo" />);
    const callback = vi.fn();
    h.provideLinks!(1, callback);
    act(() => (callback.mock.calls[0][0] as Link[])[0].hover({ clientX: 10, clientY: 20 } as MouseEvent));
    expect(screen.getByText("src/a.ts:42")).toBeInTheDocument();
  });
});

describe("Terminal embedded (OSC 8) links", () => {
  type Handler = {
    activate: (e: MouseEvent, uri: string) => void;
    hover: (e: MouseEvent, uri: string) => void;
    leave: () => void;
    allowNonHttpProtocols?: boolean;
  };
  const linkHandler = () => h.xtermInstance!.options.linkHandler as Handler;

  it("opens on Ctrl+click only", () => {
    render(<Terminal {...baseProps} />);
    linkHandler().activate({ ctrlKey: false, metaKey: false } as MouseEvent, "https://example.com/a");
    expect(openUrl).not.toHaveBeenCalled();
    linkHandler().activate({ ctrlKey: true, metaKey: false } as MouseEvent, "https://example.com/a");
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://example.com/a");
  });

  it("shows the address it opens in the hover tooltip", () => {
    render(<Terminal {...baseProps} />);
    act(() => linkHandler().hover({ clientX: 10, clientY: 20 } as MouseEvent, "https://good.com@evil.com/a"));
    expect(screen.getByRole("tooltip")).toHaveTextContent("https://evil.com/a");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Ctrl+click to open");
    linkHandler().activate({ ctrlKey: true, metaKey: false } as MouseEvent, "https://good.com@evil.com/a");
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://evil.com/a");

    act(() => linkHandler().leave());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("leaves xterm's http/https filter on", () => {
    render(<Terminal {...baseProps} />);
    expect(linkHandler().allowNonHttpProtocols).toBeFalsy();
  });
});

describe("Terminal contrast floor", () => {
  it("asks xterm for at least 4.5:1", () => {
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.minimumContrastRatio).toBe(4.5);
  });
});

describe("Terminal live font size", () => {
  it("applies a changed fontSize to the open terminal and refits", () => {
    const { rerender } = render(<Terminal {...baseProps} fontSize={14} />);
    expect(h.xtermInstance!.options.fontSize).toBe(14);
    expect(h.fit).toHaveBeenCalledTimes(1);

    rerender(<Terminal {...baseProps} fontSize={18} />);

    expect(h.xtermInstance!.options.fontSize).toBe(18);
    expect(h.fit).toHaveBeenCalledTimes(2);
  });

  it("does not refit on the mount pass, where the setup effect has already fit", () => {
    render(<Terminal {...baseProps} fontSize={18} />);

    expect(h.xtermInstance!.options.fontSize).toBe(18);
    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("does not refit when an explicit fontSize matches the default already applied", () => {
    // fontSize goes undefined -> 14, so the effect re-runs, but `?? 14` resolves
    // to the size the terminal already has: the guard must skip the refit.
    const { rerender } = render(<Terminal {...baseProps} />);
    expect(h.fit).toHaveBeenCalledTimes(1);

    rerender(<Terminal {...baseProps} fontSize={14} />);

    expect(h.fit).toHaveBeenCalledTimes(1);
  });

  it("re-checks pane size when fontSize changes", () => {
    const { rerender, queryByText } = render(<Terminal {...baseProps} fontSize={14} />);
    expect(queryByText(/too small to render/i)).not.toBeInTheDocument();

    h.xtermInstance!.cols = 20;
    rerender(<Terminal {...baseProps} fontSize={18} />);

    expect(queryByText(/too small to render/i)).toBeInTheDocument();
  });
});

describe("Terminal screen reader mode", () => {
  afterEach(() => {
    useSettings.setState({ screenReaderMode: true });
  });

  it("defaults on in the xterm constructor options", () => {
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.screenReaderMode).toBe(true);
  });

  it("passes the setting into the xterm constructor when enabled", () => {
    useSettings.setState({ screenReaderMode: true });
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.screenReaderMode).toBe(true);
  });

  it("live-applies a change to the open terminal without remounting", () => {
    useSettings.setState({ screenReaderMode: false });
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.screenReaderMode).toBe(false);

    act(() => {
      useSettings.setState({ screenReaderMode: true });
    });

    expect(h.xtermInstance!.options.screenReaderMode).toBe(true);
  });

  it("live-applies turning it back off on an already-open terminal", () => {
    useSettings.setState({ screenReaderMode: true });
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.screenReaderMode).toBe(true);

    act(() => {
      useSettings.setState({ screenReaderMode: false });
    });

    expect(h.xtermInstance!.options.screenReaderMode).toBe(false);
  });
});

describe("Terminal ConPTY compatibility", () => {
  it("tells xterm it is hosted on ConPTY once detection resolves", async () => {
    render(<Terminal {...baseProps} />);
    await act(flush);
    expect(h.xtermInstance!.options.windowsPty).toEqual({ backend: "conpty", buildNumber: 22000 });
  });

  it("leaves a terminal disposed before detection resolves untouched", async () => {
    const { unmount } = render(<Terminal {...baseProps} />);
    const instance = h.xtermInstance!;
    unmount();
    await flush();
    expect(instance.options.windowsPty).toBeUndefined();
  });
});

describe("Terminal accessibility", () => {
  it("names the terminal host after the pane label", () => {
    const { getByRole } = render(<Terminal {...baseProps} label="Claude — main" />);
    expect(getByRole("application", { name: "Terminal: Claude — main" })).toBeInTheDocument();
  });

  it("falls back to a bare 'Terminal' name when no label is given", () => {
    const { getByRole } = render(<Terminal {...baseProps} />);
    expect(getByRole("application", { name: "Terminal" })).toBeInTheDocument();
  });
});

describe("Terminal focus ring", () => {
  it("draws the ring off :focus-within, since :focus never sticks on the host", () => {
    const { getByRole } = render(<Terminal {...baseProps} />);
    const host = getByRole("application");

    expect(host).toHaveClass("focus-within:outline-2");
    expect(host).toHaveClass("focus-within:outline-ring");
    expect(host).toHaveClass("focus-within:-outline-offset-2");
  });

  it("neither suppresses the ring nor conditions it on :focus-visible", () => {
    const { getByRole } = render(<Terminal {...baseProps} />);
    const host = getByRole("application");

    // A focus-visible: ring here would never paint, and outline-none would kill
    // the global :focus-visible ring outright — both leave the pane unindicated.
    expect(host.className).not.toMatch(/focus-visible:/);
  });

  it("hands focus straight to xterm on focus, which is why the host is never :focus", () => {
    const { getByRole } = render(<Terminal {...baseProps} />);
    const host = getByRole("application") as HTMLElement;

    expect(host).toHaveAttribute("tabindex", "0");

    act(() => { host.focus(); });

    // xterm.focus() moves focus to its own helper textarea inside the host, so
    // the host only ever ends up :focus-within.
    expect(h.focus).toHaveBeenCalled();
  });
});

describe("Terminal find bar", () => {
  function openSearch() {
    act(() => {
      h.customKeyEventHandler?.({ type: "keydown", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, key: "F", preventDefault: () => {} } as unknown as KeyboardEvent);
    });
  }

  it("leaves plain Ctrl+F to the shell", () => {
    render(<Terminal {...baseProps} />);
    let passedThrough: boolean | undefined;
    act(() => {
      passedThrough = h.customKeyEventHandler?.({ type: "keydown", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, key: "f", preventDefault: () => {} } as unknown as KeyboardEvent);
    });
    expect(passedThrough).toBe(true);
    expect(screen.queryByRole("textbox", { name: "Search terminal" })).not.toBeInTheDocument();
  });

  it("Ctrl+Shift+F opens the find bar with Previous/Next/Close controls", () => {
    const { getByRole } = render(<Terminal {...baseProps} />);
    openSearch();

    expect(getByRole("button", { name: "Previous (Shift+Enter)" })).toBeInTheDocument();
    expect(getByRole("button", { name: "Next (Enter)" })).toBeInTheDocument();
    expect(getByRole("button", { name: "Close (Escape)" })).toBeInTheDocument();
  });

  it("Ctrl+Shift+F re-focuses the input when the find bar is already open", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    const input = screen.getByRole("textbox", { name: "Search terminal" });
    act(() => input.blur());
    expect(input).not.toHaveFocus();

    openSearch();

    expect(input).toHaveFocus();
  });

  it("clicking Close hides the find bar", () => {
    const { getByRole, queryByRole } = render(<Terminal {...baseProps} />);
    openSearch();

    fireEvent.click(getByRole("button", { name: "Close (Escape)" }));

    expect(queryByRole("button", { name: "Close (Escape)" })).not.toBeInTheDocument();
  });

  function typeQuery(value: string) {
    fireEvent.change(screen.getByRole("textbox", { name: "Search terminal" }), { target: { value } });
  }

  function reportResults(resultIndex: number, resultCount: number) {
    act(() => h.searchResultsCallback?.({ resultIndex, resultCount }));
  }

  it("searches incrementally with decorations enabled as the query changes", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    typeQuery("foo");

    expect(h.findNext).toHaveBeenLastCalledWith(
      "foo",
      expect.objectContaining({ incremental: true, caseSensitive: false, regex: false, wholeWord: false, decorations: expect.any(Object) }),
    );
  });

  it("shows the active match over the total from the addon's result events", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    typeQuery("foo");
    reportResults(1, 5);

    expect(screen.getByRole("status")).toHaveTextContent("2 / 5");
  });

  it("shows No results and disables Previous/Next when nothing matches", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    typeQuery("zzz");
    reportResults(-1, 0);

    expect(screen.getByRole("status")).toHaveTextContent("No results");
    expect(screen.getByRole("button", { name: "Previous (Shift+Enter)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next (Enter)" })).toBeDisabled();
  });

  it("Previous/Next search with the current options once there are results", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    typeQuery("foo");
    reportResults(0, 3);

    fireEvent.click(screen.getByRole("button", { name: "Next (Enter)" }));
    expect(h.findNext).toHaveBeenLastCalledWith("foo", expect.objectContaining({ incremental: false }));
    fireEvent.click(screen.getByRole("button", { name: "Previous (Shift+Enter)" }));
    expect(h.findPrevious).toHaveBeenLastCalledWith("foo", expect.objectContaining({ decorations: expect.any(Object) }));
  });

  it.each([
    ["Match case", "caseSensitive"],
    ["Match whole word", "wholeWord"],
    ["Use regular expression", "regex"],
  ])("the %s toggle is pressed state and re-runs the search with %s", (name, option) => {
    render(<Terminal {...baseProps} />);
    openSearch();
    typeQuery("foo");
    const toggle = screen.getByRole("button", { name });
    expect(toggle).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(h.findNext).toHaveBeenLastCalledWith("foo", expect.objectContaining({ [option]: true }));
  });

  it("reports an invalid regex instead of searching with it", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    fireEvent.click(screen.getByRole("button", { name: "Use regular expression" }));
    h.findNext.mockClear();
    typeQuery("(");

    expect(screen.getByRole("status")).toHaveTextContent("Invalid regex");
    expect(h.findNext).not.toHaveBeenCalled();
  });

  it("Escape inside the terminal closes the open find bar and clears decorations", () => {
    render(<Terminal {...baseProps} />);
    openSearch();
    let handled: boolean | undefined;
    act(() => {
      handled = h.customKeyEventHandler?.({ type: "keydown", key: "Escape", preventDefault: () => {} } as unknown as KeyboardEvent);
    });

    expect(handled).toBe(false);
    expect(screen.queryByRole("textbox", { name: "Search terminal" })).not.toBeInTheDocument();
    expect(h.clearDecorations).toHaveBeenCalled();
  });
});

function pressKey(over: Partial<KeyboardEvent>) {
  const preventDefault = vi.fn();
  let handled: boolean | undefined;
  act(() => {
    handled = h.customKeyEventHandler?.({
      type: "keydown",
      key: "",
      code: "",
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      preventDefault,
      stopPropagation: () => {},
      ...over,
    } as unknown as KeyboardEvent);
  });
  return { handled, preventDefault };
}

describe("Terminal copy mode and digit-row shortcuts", () => {
  it("Ctrl+Shift+Space enters copy mode", () => {
    render(<Terminal {...baseProps} />);
    const { handled } = pressKey({ ctrlKey: true, shiftKey: true, key: " ", code: "Space" });
    expect(handled).toBe(false);
    expect(screen.getByText(/COPY MODE/)).toBeInTheDocument();
  });

  it("enters copy mode from the physical space bar even when key isn't a space", () => {
    render(<Terminal {...baseProps} />);
    pressKey({ ctrlKey: true, shiftKey: true, key: "Unidentified", code: "Space" });
    expect(screen.getByText(/COPY MODE/)).toBeInTheDocument();
  });

  it.each(["Enter", "1", "x"])("keeps %s from the program in copy mode", (key) => {
    render(<Terminal {...baseProps} />);
    pressKey({ ctrlKey: true, shiftKey: true, key: " ", code: "Space" });
    const { handled, preventDefault } = pressKey({ key });
    expect(handled).toBe(false);
    expect(preventDefault).toHaveBeenCalled();
    expect(screen.getByText(/COPY MODE/)).toBeInTheDocument();
  });

  it("keeps Alt+1 from the pane's permission card in copy mode", () => {
    render(<Terminal {...baseProps} />);
    pressKey({ ctrlKey: true, shiftKey: true, key: " ", code: "Space" });
    const stopPropagation = vi.fn();
    pressKey({ altKey: true, key: "1", code: "Digit1", stopPropagation });
    expect(stopPropagation).toHaveBeenCalled();
  });

  it.each([{ ctrlKey: true, key: "c" }, { metaKey: true, key: "c" }, { ctrlKey: true, shiftKey: true, key: "C" }])(
    "copies the selection and leaves copy mode with %o",
    (keys) => {
      h.writeText.mockResolvedValue(undefined);
      h.selection = "picked";
      render(<Terminal {...baseProps} />);
      pressKey({ ctrlKey: true, shiftKey: true, key: " ", code: "Space" });
      const { handled, preventDefault } = pressKey(keys);
      expect(handled).toBe(false);
      expect(preventDefault).toHaveBeenCalled();
      expect(h.writeText).toHaveBeenCalledWith("picked");
      expect(screen.queryByText(/COPY MODE/)).not.toBeInTheDocument();
    },
  );

  describe("composed text", () => {
    const COPY_MODE = { ctrlKey: true, shiftKey: true, key: " ", code: "Space" };
    const compose = (...types: string[]) => {
      const host = screen.getByRole("application");
      const input = host.appendChild(document.createElement("textarea"));
      const reached: string[] = [];
      types.forEach((type) => input.addEventListener(type, () => reached.push(type)));
      types.forEach((type) => input.dispatchEvent(new Event(type, { bubbles: true })));
      input.remove();
      return reached;
    };

    it("stays away from xterm in copy mode, and reaches it again after", () => {
      render(<Terminal {...baseProps} />);
      pressKey(COPY_MODE);
      const events = ["compositionstart", "compositionupdate", "compositionend", "input"];
      expect(compose(...events)).toEqual([]);
      pressKey({ key: "Escape" });
      expect(compose(...events)).toEqual(events);
    });

    it("is kept or dropped as a whole when copy mode changes meanwhile", () => {
      render(<Terminal {...baseProps} />);
      expect(compose("compositionstart")).toEqual(["compositionstart"]);
      pressKey(COPY_MODE);
      expect(compose("compositionend")).toEqual(["compositionend"]);
      expect(compose("compositionstart")).toEqual([]);
      pressKey({ key: "Escape" });
      expect(compose("compositionend")).toEqual([]);
    });
  });

  it("hands AZERTY Ctrl+Digit6 ('-') to the workspace switch instead of zooming out", () => {
    const onShortcut = vi.fn(() => true);
    const before = useSettings.getState().terminalFontSize;
    render(<Terminal {...baseProps} onShortcut={onShortcut} />);
    const { handled } = pressKey({ ctrlKey: true, key: "-", code: "Digit6" });
    expect(handled).toBe(false);
    expect(onShortcut).toHaveBeenCalledWith(expect.objectContaining({ code: "Digit6" }));
    expect(useSettings.getState().terminalFontSize).toBe(before);
  });
});

describe("Terminal held keys", () => {
  const ALT_1 = { altKey: true, key: "1", code: "Digit1" };
  const ENTER = { key: "Enter", code: "Enter" };

  it.each([
    ["the shortcut no longer applies", ALT_1],
    ["its modifier is released first", { ...ALT_1, altKey: false }],
  ])("keeps a shortcut's repeats from the program when %s", (_, held) => {
    const onShortcut = vi.fn(() => false).mockReturnValueOnce(true);
    render(<Terminal {...baseProps} onShortcut={onShortcut} />);
    expect(pressKey({ ...ALT_1, altKey: false }).handled).toBe(true);
    expect(pressKey(ALT_1).handled).toBe(false);
    expect(pressKey({ altKey: true, key: "Alt", code: "AltLeft" }).handled).toBe(true);
    const { handled, preventDefault } = pressKey({ ...held, repeat: true });
    expect(handled).toBe(false);
    expect(preventDefault).toHaveBeenCalled();
  });

  it("passes on a key it was given first, a modifier pressed meanwhile included", () => {
    render(<Terminal {...baseProps} />);
    expect(pressKey(ENTER).handled).toBe(true);
    pressKey({ shiftKey: true, key: "Shift", code: "ShiftLeft" });
    expect(pressKey({ ...ENTER, repeat: true }).handled).toBe(true);
  });

  it("drops the repeats of a key first pressed outside, until it is pressed again", () => {
    const { container } = render(<Terminal {...baseProps} />);
    expect(pressKey({ ...ENTER, repeat: true }).handled).toBe(false);
    expect(pressKey(ENTER).handled).toBe(true);
    container.querySelectorAll("div").forEach((element) => fireEvent.focusOut(element));
    expect(pressKey({ ...ENTER, repeat: true }).handled).toBe(false);
    expect(pressKey(ENTER).handled).toBe(true);
    expect(pressKey({ ...ENTER, repeat: true }).handled).toBe(true);
  });

  it.each(["Shift", "CapsLock", "NumLock"])("keeps a key repeating when %s is pressed meanwhile", (key) => {
    render(<Terminal {...baseProps} />);
    pressKey(ENTER);
    pressKey({ key, code: key });
    expect(pressKey({ ...ENTER, repeat: true }).handled).toBe(true);
  });

  it("repeats a line break only where Shift+Enter was first pressed, and never as Enter", () => {
    render(<Terminal {...baseProps} />);
    const SHIFT_ENTER = { ...ENTER, shiftKey: true };
    pressKey({ ...SHIFT_ENTER, repeat: true });
    expect(h.input).not.toHaveBeenCalled();
    expect(pressKey(SHIFT_ENTER).preventDefault).toHaveBeenCalled();
    pressKey({ ...SHIFT_ENTER, repeat: true });
    expect(h.input.mock.calls).toEqual([["\x1b\r"], ["\x1b\r"]]);
    expect(pressKey({ ...ENTER, repeat: true }).handled).toBe(false);
  });

  it("drops a key still down from outside that is not marked as a repeat", () => {
    render(<Terminal {...baseProps} />);
    const digit = () => new KeyboardEvent("keydown", { key: "1", code: "Digit1", bubbles: true, cancelable: true });
    const deliver = (event: KeyboardEvent) => {
      document.body.dispatchEvent(event);
      return h.customKeyEventHandler?.(event);
    };
    fireEvent.keyDown(document.body, ALT_1);
    fireEvent.keyUp(document.body, { key: "Alt", code: "AltLeft" });
    expect(deliver(digit())).toBe(false);
    fireEvent.keyUp(document.body, { key: "1", code: "Digit1" });
    expect(deliver(digit())).toBe(true);
    fireEvent.keyUp(document.body, { key: "1", code: "Digit1" });
  });

  it("drops the repeats of the Escape that closed the find bar", () => {
    render(<Terminal {...baseProps} />);
    pressKey({ ctrlKey: true, shiftKey: true, key: "F", code: "KeyF" });
    expect(pressKey({ key: "Escape", code: "Escape" }).handled).toBe(false);
    expect(pressKey({ key: "Escape", code: "Escape", repeat: true }).handled).toBe(false);
  });
});

describe("Terminal clipboard shortcuts", () => {
  it("Ctrl+Shift+C copies the selection without reaching the PTY", () => {
    h.writeText.mockResolvedValue(undefined);
    h.selection = "picked";
    render(<Terminal {...baseProps} />);

    const { handled, preventDefault } = pressKey({ ctrlKey: true, shiftKey: true, key: "C" });

    expect(handled).toBe(false);
    expect(preventDefault).toHaveBeenCalled();
    expect(h.writeText).toHaveBeenCalledWith("picked");
  });

  it("Ctrl+Shift+C with no selection is still swallowed and copies nothing", () => {
    render(<Terminal {...baseProps} />);

    const { handled } = pressKey({ ctrlKey: true, shiftKey: true, key: "C" });

    expect(handled).toBe(false);
    expect(h.writeText).not.toHaveBeenCalled();
  });

  it("Ctrl+V pastes clipboard text and does not send the image trigger", async () => {
    h.readText.mockResolvedValue("hello");
    render(<Terminal {...baseProps} />);

    const { handled, preventDefault } = pressKey({ ctrlKey: true, key: "v" });
    await flush();

    expect(handled).toBe(false);
    expect(preventDefault).toHaveBeenCalled();
    expect(h.paste).toHaveBeenCalledWith("hello");
    expect(h.input).not.toHaveBeenCalled();
  });

  it("Ctrl+V on an image-only clipboard forwards the image trigger", async () => {
    h.readText.mockRejectedValue(new Error("no text"));
    h.readImage.mockResolvedValue({});
    render(<Terminal {...baseProps} />);

    pressKey({ ctrlKey: true, key: "v" });
    await flush();

    expect(h.input).toHaveBeenCalledWith("\x16");
    expect(h.paste).not.toHaveBeenCalled();
  });

  it("Ctrl+Shift+V pastes text but never the image trigger", async () => {
    h.readText.mockRejectedValue(new Error("no text"));
    h.readImage.mockResolvedValue({});
    render(<Terminal {...baseProps} />);

    const { handled } = pressKey({ ctrlKey: true, shiftKey: true, key: "V" });
    await flush();

    expect(handled).toBe(false);
    expect(h.readImage).not.toHaveBeenCalled();
    expect(h.input).not.toHaveBeenCalled();
  });
});

describe("Terminal font zoom shortcuts", () => {
  const update = vi.fn();
  const originalUpdate = useSettings.getState().update;

  beforeEach(() => {
    update.mockReset();
    useSettings.setState({ update, terminalFontSize: 14 });
  });

  afterEach(() => {
    useSettings.setState({ update: originalUpdate, terminalFontSize: 14 });
  });

  it.each([
    ["=", 15],
    ["-", 13],
    ["0", 14],
  ])("Ctrl+%s sets the global terminal font size to %i", (key, expected) => {
    useSettings.setState({ terminalFontSize: 14 });
    render(<Terminal {...baseProps} />);

    const { handled, preventDefault } = pressKey({ ctrlKey: true, key });

    expect(handled).toBe(false);
    expect(preventDefault).toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({ terminalFontSize: expected });
  });

  it("Ctrl+0 resets a zoomed size back to the default", () => {
    useSettings.setState({ terminalFontSize: 19 });
    render(<Terminal {...baseProps} />);

    pressKey({ ctrlKey: true, key: "0" });

    expect(update).toHaveBeenCalledWith({ terminalFontSize: 14 });
  });

  it("clamps at the maximum size", () => {
    useSettings.setState({ terminalFontSize: 20 });
    render(<Terminal {...baseProps} />);

    pressKey({ ctrlKey: true, key: "=" });

    expect(update).toHaveBeenCalledWith({ terminalFontSize: 20 });
  });
});

describe("Terminal scrollback setting", () => {
  afterEach(() => {
    useSettings.setState({ terminalScrollback: 10_000 });
  });

  it("constructs xterm with the configured scrollback", () => {
    useSettings.setState({ terminalScrollback: 50_000 });
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.scrollback).toBe(50_000);
  });

  it("live-applies a scrollback change to the open terminal", () => {
    render(<Terminal {...baseProps} />);
    expect(h.xtermInstance!.options.scrollback).toBe(10_000);

    act(() => useSettings.setState({ terminalScrollback: 1_000 }));

    expect(h.xtermInstance!.options.scrollback).toBe(1_000);
  });
});

describe("Terminal context menu", () => {
  function openMenu() {
    fireEvent.contextMenu(screen.getByRole("application"));
  }

  it("offers Copy / Paste / Select all / Search / Clear", () => {
    render(<Terminal {...baseProps} />);
    openMenu();

    for (const name of ["Copy", "Paste", "Select all", "Search", "Clear"]) {
      expect(screen.getByRole("menuitem", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    }
  });

  it("disables Copy until there is a selection", () => {
    render(<Terminal {...baseProps} />);
    openMenu();
    expect(screen.getByRole("menuitem", { name: /^Copy/ })).toHaveAttribute("data-disabled");
  });

  it("Copy writes the current selection to the clipboard", () => {
    h.writeText.mockResolvedValue(undefined);
    render(<Terminal {...baseProps} />);
    h.selection = "chosen";
    act(() => h.selectionCallback?.());
    openMenu();

    fireEvent.click(screen.getByRole("menuitem", { name: /^Copy/ }));

    expect(h.writeText).toHaveBeenCalledWith("chosen");
  });

  it("Paste pastes clipboard text into the terminal", async () => {
    h.readText.mockResolvedValue("pasted");
    render(<Terminal {...baseProps} />);
    openMenu();

    fireEvent.click(screen.getByRole("menuitem", { name: /^Paste/ }));
    await flush();

    expect(h.paste).toHaveBeenCalledWith("pasted");
  });

  it("disables Paste for a read-only log pane", () => {
    render(<Terminal {...baseProps} kind="log" />);
    openMenu();
    expect(screen.getByRole("menuitem", { name: /^Paste/ })).toHaveAttribute("data-disabled");
  });

  it("Select all and Clear act on the terminal", () => {
    render(<Terminal {...baseProps} />);
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Select all/ }));
    expect(h.selectAll).toHaveBeenCalled();

    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Clear/ }));
    expect(h.clear).toHaveBeenCalled();
  });

  it("Search opens the find bar", () => {
    render(<Terminal {...baseProps} />);
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Search/ }));
    expect(screen.getByRole("textbox", { name: "Search terminal" })).toBeInTheDocument();
  });

  it("Search leaves focus on the find bar input after the menu closes", async () => {
    render(<Terminal {...baseProps} />);
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: /^Search/ }));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());

    await waitFor(() => expect(screen.getByRole("textbox", { name: "Search terminal" })).toHaveFocus());
  });
});

describe("Terminal copy on select", () => {
  afterEach(() => {
    useSettings.setState({ copyOnSelect: false });
  });

  it("copies the selection on mouseup when enabled", () => {
    h.writeText.mockResolvedValue(undefined);
    useSettings.setState({ copyOnSelect: true });
    render(<Terminal {...baseProps} />);
    h.selection = "dragged";

    fireEvent.mouseUp(screen.getByRole("application"));

    expect(h.writeText).toHaveBeenCalledWith("dragged");
  });

  it("does not copy when disabled", () => {
    render(<Terminal {...baseProps} />);
    h.selection = "dragged";

    fireEvent.mouseUp(screen.getByRole("application"));

    expect(h.writeText).not.toHaveBeenCalled();
  });

  it("does not copy an empty selection", () => {
    useSettings.setState({ copyOnSelect: true });
    render(<Terminal {...baseProps} />);

    fireEvent.mouseUp(screen.getByRole("application"));

    expect(h.writeText).not.toHaveBeenCalled();
  });
});
