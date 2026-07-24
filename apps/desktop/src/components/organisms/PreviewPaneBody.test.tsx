import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { PreviewPaneBody } from "./PreviewPaneBody";
import { formatGrabPayloadAsMarkdown } from "@/lib/formatGrabPayloadAsMarkdown";
import { useOverlayVisibility } from "@/store/overlayVisibility";
import type { BrowserGrabComputedStyles } from "@atelier/shared";

type PreviewNavigatedPayload = { id: string; url: string; canGoBack: boolean; canGoForward: boolean; gen: number };
type GrabSelectedPayload = {
  id: string;
  type: "select" | "context";
  selector: string;
  domPath: string;
  classes: string[];
  accessibility: { role: string | null; accessibleName: string | null };
  computedStyles: Record<string, string>;
  htmlSnippet: string;
  textSnippet: string;
  nearbyText: string[];
  reactComponentName: string | null;
  reactSourceFile: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  screenshot: { dataUrl: string; byteSize: number } | null;
};

const GRAB_COMPUTED_STYLES: BrowserGrabComputedStyles = {
  display: "block",
  position: "static",
  width: "0px",
  height: "0px",
  margin: "0px",
  padding: "0px",
  color: "",
  backgroundColor: "",
  border: "",
  borderRadius: "",
  fontFamily: "",
  fontSize: "",
  fontWeight: "",
  lineHeight: "",
  textAlign: "",
  zIndex: "",
};

function grabSelectedPayload(overrides: Partial<GrabSelectedPayload> & Pick<GrabSelectedPayload, "id" | "selector">): GrabSelectedPayload {
  return {
    type: "select",
    domPath: overrides.selector,
    classes: [],
    accessibility: { role: null, accessibleName: null },
    computedStyles: GRAB_COMPUTED_STYLES,
    htmlSnippet: "",
    textSnippet: "",
    nearbyText: [],
    reactComponentName: null,
    reactSourceFile: null,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    screenshot: null,
    ...overrides,
  };
}

const { mockInvoke, mockOpenUrl, mockSaveDialog, mockSubscribeById, mockUseLastFocusedTerminalPane, mockWriteText } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockOpenUrl: vi.fn().mockResolvedValue(undefined),
  mockSaveDialog: vi.fn().mockResolvedValue(null),
  mockSubscribeById: vi.fn((_event: string, _id: string, _onMatch: (p: PreviewNavigatedPayload | GrabSelectedPayload) => void) => () => {}),
  mockUseLastFocusedTerminalPane: vi.fn(() => undefined as string | undefined),
  mockWriteText: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mockSaveDialog }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));
vi.mock("@/lib/tauriEventSubscription", () => ({ subscribeById: mockSubscribeById }));
vi.mock("@/store/workspaces", () => ({ useLastFocusedTerminalPane: mockUseLastFocusedTerminalPane }));

function ptyWriteCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "pty_write");
}

/** Finds the onMatch callback the preview-navigated subscription registered, and invokes
 * it — simulating the native WebView2 NavigationCompleted event reaching the frontend.
 * Injects the gen the current preview_open used so the hook's gen filter accepts it. */
function emitNavigated(payload: Omit<PreviewNavigatedPayload, "gen"> & { gen?: number }) {
  const gen = payload.gen ?? mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")?.[1]?.gen;
  const call = mockSubscribeById.mock.calls.find(([event]) => event === "preview-navigated");
  act(() => call?.[2]({ ...payload, gen }));
}

/** Finds the onMatch callback the preview-grab-selected subscription registered, and
 * invokes it — simulating the injected overlay script's selection reaching the frontend. */
function emitGrabSelected(payload: GrabSelectedPayload) {
  const call = mockSubscribeById.mock.calls.find(([event]) => event === "preview-grab-selected");
  act(() => call?.[2](payload));
}

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const NON_ZERO_RECT: DOMRect = {
  left: 100,
  top: 200,
  width: 300,
  height: 400,
  right: 400,
  bottom: 600,
  x: 100,
  y: 200,
  toJSON: () => ({}),
};

const baseProps = {
  paneId: "s1",
  workspaceId: "ws1",
  url: "http://localhost:5173",
  detectedUrl: null,
  visible: true,
  onOpenUrl: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  // clearAllMocks resets call history but not a custom mockImplementation a test may have
  // set (e.g. to reject pty_write) — restore the shared default so that override can't
  // leak into later tests.
  mockInvoke.mockResolvedValue(undefined);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
  // GrabConfirmationSheet's Radix Sheet portals into document.body, outside RTL's
  // per-render container — clear any leftover content, and reset the module-level
  // overlay store, so useAnyOverlayOpen's real MutationObserver (unmocked here)
  // doesn't carry a stale "open" state over from a prior test in this file.
  document.body.innerHTML = "";
  useOverlayVisibility.setState({ anyOverlayOpen: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PreviewPaneBody", () => {
  it("renders the active URL in the URL bar input", () => {
    render(<PreviewPaneBody {...baseProps} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("does not show detection banner when detectedUrl is null", () => {
    render(<PreviewPaneBody {...baseProps} detectedUrl={null} />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("does not show detection banner when detectedUrl equals url", () => {
    render(<PreviewPaneBody {...baseProps} detectedUrl="http://localhost:5173" />);
    expect(screen.queryByText(/dev server detected/i)).not.toBeInTheDocument();
  });

  it("shows detection banner when detectedUrl differs from url", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    expect(screen.getByText(/dev server detected/i)).toBeInTheDocument();
    expect(screen.getByText(/localhost:5173/)).toBeInTheDocument();
  });

  it("calls onOpenUrl with detectedUrl when banner Open button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" onOpenUrl={onOpenUrl} />);
    fireEvent.click(screen.getByRole("button", { name: "Open http://localhost:5173" }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("opens the detected URL in the default browser when the banner's browser button is clicked", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    fireEvent.click(screen.getByRole("button", { name: "Open http://localhost:5173 in default browser" }));
    expect(mockOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("shows an external-open button for the active url and opens it in the default browser", () => {
    render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
    fireEvent.click(screen.getByRole("button", { name: /open in default browser/i }));
    expect(mockOpenUrl).toHaveBeenCalledWith("http://localhost:5173");
  });

  it("does not show the external-open button when there is no active url", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl={null} />);
    expect(screen.queryByRole("button", { name: /open in default browser/i })).not.toBeInTheDocument();
  });

  it("calls onOpenUrl when Enter is pressed in the URL input", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewPaneBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:3000" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:3000");
  });

  it("calls invoke preview_open when a url is provided", () => {
    render(<PreviewPaneBody {...baseProps} />);
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({
      id: "s1",
      url: "http://localhost:5173",
    }));
  });

  it("calls invoke preview_close on unmount", () => {
    const { unmount } = render(<PreviewPaneBody {...baseProps} />);
    unmount();
    expect(mockInvoke).toHaveBeenCalledWith("preview_close", expect.objectContaining({ id: "s1" }));
  });

  it("passes the same gen to preview_close as was sent to preview_open on unmount", async () => {
    const { unmount } = render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    const openCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open");
    const openGen = openCall![1].gen;
    unmount();
    const closeCall = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_close");
    expect(closeCall![1].gen).toBe(openGen);
  });

  it("uses a higher gen for preview_open after the url prop changes", async () => {
    const { rerender } = render(
      <PreviewPaneBody {...baseProps} url="http://localhost:5173" />,
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ url: "http://localhost:5173" }),
      ),
    );
    const gen1 = mockInvoke.mock.calls.find(
      ([cmd, a]) => cmd === "preview_open" && a?.url === "http://localhost:5173",
    )![1].gen as number;

    rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ url: "http://localhost:3000" }),
      ),
    );
    const gen2 = mockInvoke.mock.calls.find(
      ([cmd, a]) => cmd === "preview_open" && a?.url === "http://localhost:3000",
    )![1].gen as number;

    expect(gen2).toBeGreaterThan(gen1);
  });

  it("pre-fills input with detectedUrl when url is null", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("pre-fills input with empty string when both url and detectedUrl are null", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl={null} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    expect(input).toHaveValue("");
  });

  it("calls onOpenUrl with current input value when reload button is clicked", () => {
    const onOpenUrl = vi.fn();
    render(<PreviewPaneBody {...baseProps} onOpenUrl={onOpenUrl} />);
    const input = screen.getByRole("textbox", { name: /preview url/i });
    fireEvent.change(input, { target: { value: "http://localhost:8000" } });
    fireEvent.click(screen.getByRole("button", { name: /reload preview/i }));
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:8000");
  });

  it("does not call invoke preview_open when the panel element has zero dimensions", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      ...NON_ZERO_RECT,
      width: 0,
      height: 0,
    });
    render(<PreviewPaneBody {...baseProps} />);
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_open", expect.anything());
  });

  it("shows an error banner when preview_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("WebView2 init failed");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeInTheDocument();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("WebView2 init failed");
  });

  it("dismisses the error banner when the dismiss button is clicked", async () => {
    mockInvoke.mockRejectedValueOnce("some error");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /dismiss error/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("calls preview_open exactly once while the first open is still in-flight", () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {}));
    render(<PreviewPaneBody {...baseProps} />);
    window.dispatchEvent(new Event("resize"));
    const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
    expect(openCalls).toHaveLength(1);
  });

  it("does not retry preview_open on subsequent events after the first open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("WebView2 init failed");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    window.dispatchEvent(new Event("resize"));
    const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
    expect(openCalls).toHaveLength(1);
  });

  it("shows an error banner when preview_resize rejects after a successful open", async () => {
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce("resize failed");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("resize failed");
    });
  });

  it("calls preview_resize exactly once while a resize is still in-flight", async () => {
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise(() => {}));
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
    window.dispatchEvent(new Event("resize"));
    const resizeCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize");
    expect(resizeCalls).toHaveLength(1);
  });

  it("fires a second preview_resize after the first settles while a second resize was pending", async () => {
    let resolveFirstResize: () => void = () => {};
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise<void>((resolve) => { resolveFirstResize = resolve; }));
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );

    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });

    window.dispatchEvent(new Event("resize"));
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
    ).toHaveLength(1);

    resolveFirstResize();
    await waitFor(() => {
      expect(
        mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
      ).toHaveLength(2);
    });
  });

  it("fires another preview_resize after the first one rejects while a second resize was pending", async () => {
    let rejectFirstResize: (reason: string) => void = () => {};
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise<void>((_, reject) => { rejectFirstResize = reject; }))
      .mockResolvedValueOnce(undefined);
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );

    window.dispatchEvent(new Event("resize"));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });

    window.dispatchEvent(new Event("resize"));
    expect(
      mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
    ).toHaveLength(1);

    rejectFirstResize("resize failed");
    await waitFor(() => {
      expect(
        mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize"),
      ).toHaveLength(2);
    });
  });

  it("threads visible=false through to preview_open, and shows it once visible flips to true", async () => {
    const { rerender } = render(<PreviewPaneBody {...baseProps} visible={false} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ id: "s1", visible: false }),
      ),
    );
    mockInvoke.mockClear();
    rerender(<PreviewPaneBody {...baseProps} visible={true} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ id: "s1", visible: true }),
      ),
    );
  });

  it("input shows the new url when the url prop changes", () => {
    const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
    expect(screen.getByRole("textbox", { name: /preview url/i })).toHaveValue("http://localhost:5173");

    rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);
    expect(screen.getByRole("textbox", { name: /preview url/i })).toHaveValue("http://localhost:3000");
  });

  describe("grab mode (#199)", () => {
    it("renders the grab-mode toggle disarmed by default", () => {
      render(<PreviewPaneBody {...baseProps} />);
      const btn = screen.getByRole("button", { name: /enter grab mode/i });
      expect(btn).toHaveAttribute("aria-pressed", "false");
    });

    it("arms grab mode and flips the toggle when clicked", () => {
      render(<PreviewPaneBody {...baseProps} />);
      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { id: "s1", armed: true });
      expect(screen.getByRole("button", { name: /exit grab mode/i })).toHaveAttribute("aria-pressed", "true");
    });

    it("does not render the confirmation sheet while disarmed", () => {
      render(<PreviewPaneBody {...baseProps} />);
      expect(screen.queryByText(/Grabbed element/)).not.toBeInTheDocument();
    });

    it("renders the confirmation sheet with selector and dimensions once armed and a selection arrives", () => {
      render(<PreviewPaneBody {...baseProps} />);

      // A selection while still disarmed must not render the sheet.
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", width: 120, height: 40 }));
      expect(screen.queryByText(/div:nth-of-type\(2\)/)).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", width: 120, height: 40 }));

      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
      expect(screen.getByText(/div:nth-of-type\(2\)/)).toBeInTheDocument();
      expect(screen.getByText(/120×40/)).toBeInTheDocument();
    });

    it("hides the native preview webview while the confirmation sheet is open, and shows it again on close", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({ id: "s1", visible: true })),
      );
      mockInvoke.mockClear();

      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)" }));

      // The sheet (ordinary DOM) can never paint above a native WebView2 child window,
      // so opening it must hide the webview rather than leave it on top of the sheet.
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith(
          "preview_set_visible",
          expect.objectContaining({ id: "s1", visible: false }),
        ),
      );
      mockInvoke.mockClear();

      fireEvent.click(screen.getByRole("button", { name: /cancel/i }));

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith(
          "preview_set_visible",
          expect.objectContaining({ id: "s1", visible: true }),
        ),
      );
    });

    it("surfaces a Save Screenshot write failure via the error banner", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(
        grabSelectedPayload({
          id: "s1",
          selector: "div:nth-of-type(2)",
          screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 },
        }),
      );

      mockSaveDialog.mockResolvedValueOnce("/tmp/shot.png");
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "write_binary_file") return Promise.reject({ code: "io_error", message: "disk full" });
        return Promise.resolve(undefined);
      });

      fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
      // The sheet is still open (a Radix modal), which marks the rest of the tree
      // aria-hidden — so the ErrorBanner isn't reachable via role="alert" here; assert on
      // its text instead.
      await waitFor(() => expect(screen.getByText("disk full")).toBeInTheDocument());
    });
  });

  describe("attach to AI (#205)", () => {
    function armAndSelect() {
      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", htmlSnippet: "<div>hi</div>" }));
    }

    it("writes the formatted markdown into the last-focused pane's PTY input and closes the sheet", async () => {
      mockUseLastFocusedTerminalPane.mockReturnValue("agent-session-1");
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      const [, { id, data }] = ptyWriteCalls()[0];
      expect(id).toBe("agent-session-1");
      expect(data).toContain("div:nth-of-type(2)");
      expect(data).not.toMatch(/\n$/);
      await waitFor(() => expect(screen.queryByText(/Grabbed element/)).not.toBeInTheDocument());
    });

    it("writes soft newlines, not raw \\n, so the shell/agent can't treat a line break as Enter", async () => {
      mockUseLastFocusedTerminalPane.mockReturnValue("agent-session-1");
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      const data: string = ptyWriteCalls()[0][1].data;
      expect(data).not.toContain("\n");
      expect(data).toContain("\x1b\r");
    });

    it("clears a previous no-pane error once a retried attach succeeds", async () => {
      mockUseLastFocusedTerminalPane.mockReturnValue(undefined);
      const { rerender } = render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();
      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));
      expect(screen.getByText(/no active ai pane/i)).toBeInTheDocument();

      mockUseLastFocusedTerminalPane.mockReturnValue("agent-session-1");
      rerender(<PreviewPaneBody {...baseProps} />);
      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      await waitFor(() => expect(screen.queryByText(/no active ai pane/i)).not.toBeInTheDocument());
    });

    it("resolves the last-focused pane by workspaceId, not paneId", () => {
      mockUseLastFocusedTerminalPane.mockReturnValue("agent-session-1");
      render(<PreviewPaneBody {...baseProps} workspaceId="ws-42" />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      expect(mockUseLastFocusedTerminalPane).toHaveBeenCalledWith("ws-42");
    });

    it("shows an error banner and does not write or close the sheet when no pane is focused", () => {
      mockUseLastFocusedTerminalPane.mockReturnValue(undefined);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      expect(ptyWriteCalls()).toHaveLength(0);
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();

      // Exactly one error surface, not two: the outer sibling ErrorBanner must stay
      // suppressed (it would sit invisibly behind the sheet's overlay) while the
      // in-sheet one shows the message — this is the actual bug this branch fixes.
      const errorMatches = screen.getAllByText(/no active ai pane/i);
      expect(errorMatches).toHaveLength(1);
      expect(screen.queryAllByLabelText("Dismiss error")).toHaveLength(1);
    });

    it("surfaces a pty_write failure via the in-sheet error banner instead of silently closing", async () => {
      mockUseLastFocusedTerminalPane.mockReturnValue("stale-session");
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "pty_write" ? Promise.reject({ message: "no pty session: stale-session" }) : Promise.resolve(undefined),
      );
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      await waitFor(() => expect(screen.getByText("no pty session: stale-session")).toBeInTheDocument());
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
    });
  });

  describe("copy as markdown (#207)", () => {
    function armAndSelect() {
      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", htmlSnippet: "<div>hi</div>" }));
    }

    it("writes the exact markdown formatGrabPayloadAsMarkdown would produce to the clipboard", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
      await waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));

      const written: string = mockWriteText.mock.calls[0][0];
      expect(written).toContain("div:nth-of-type(2)");
      expect(written).toContain("<div>hi</div>");
      expect(written).toBe(formatGrabPayloadAsMarkdown({
        target: {
          selector: "div:nth-of-type(2)",
          domPath: "div:nth-of-type(2)",
          classes: [],
          accessibility: { role: null, accessibleName: null },
          computedStyles: GRAB_COMPUTED_STYLES,
          htmlSnippet: "<div>hi</div>",
          textSnippet: "",
          nearbyText: [],
          reactComponentName: null,
          reactSourceFile: null,
          rect: { x: 0, y: 0, width: 0, height: 0 },
        },
        screenshot: null,
        pageContext: { url: baseProps.url, title: "" },
        intent: "change",
        priority: "suggestion",
        userComment: "",
        timestamp: "2024-01-01T00:00:00.000Z",
      }));
    });

    it("works with zero panes/sessions running — writes to the clipboard without any active-pane check", async () => {
      mockUseLastFocusedTerminalPane.mockReturnValue(undefined);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
      await waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));

      expect(screen.queryByText(/no active ai pane/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("keeps the sheet open after a successful copy", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
      await waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));

      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
    });

    it("allows a subsequent Attach after a Copy in the same sheet session", async () => {
      mockUseLastFocusedTerminalPane.mockReturnValue("agent-session-1");
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
      await waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(ptyWriteCalls()[0][1].id).toBe("agent-session-1");
      await waitFor(() => expect(screen.queryByText(/Grabbed element/)).not.toBeInTheDocument());
    });

    it("surfaces a clipboard write failure via the error banner and keeps the sheet open", async () => {
      mockWriteText.mockRejectedValueOnce({ message: "clipboard access denied" });
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));

      // The sheet is still open (a Radix modal), which marks the rest of the tree
      // aria-hidden — so the ErrorBanner isn't reachable via role="alert" here; assert on
      // its text instead.
      await waitFor(() => expect(screen.getByText("clipboard access denied")).toBeInTheDocument());
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
    });
  });

  describe("back/forward navigation", () => {
    it("renders Back and Forward disabled before any navigation state is known", () => {
      render(<PreviewPaneBody {...baseProps} />);
      expect(screen.getByRole("button", { name: "Go back" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Go forward" })).toBeDisabled();
    });

    it("enables Back/Forward per a preview-navigated event and updates the URL input", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );

      emitNavigated({ id: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: true });

      expect(screen.getByRole("button", { name: "Go back" })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: "Go forward" })).not.toBeDisabled();
      expect(screen.getByRole("textbox", { name: /preview url/i })).toHaveValue("http://localhost:5173/page2");
    });

    it("disables Forward again when a subsequent event reports no forward history", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );

      emitNavigated({ id: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: true });
      emitNavigated({ id: "s1", url: "http://localhost:5173/page3", canGoBack: true, canGoForward: false });

      expect(screen.getByRole("button", { name: "Go forward" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Go back" })).not.toBeDisabled();
    });

    it("clicking Back invokes preview_navigate(back:true) with the same id/gen as preview_open", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );
      const openGen = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")![1].gen;

      emitNavigated({ id: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: false });
      fireEvent.click(screen.getByRole("button", { name: "Go back" }));

      expect(mockInvoke).toHaveBeenCalledWith("preview_navigate", { id: "s1", gen: openGen, back: true });
    });

    it("clicking Forward invokes preview_navigate(back:false) with the same id/gen as preview_open", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );
      const openGen = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")![1].gen;

      emitNavigated({ id: "s1", url: "http://localhost:5173/page2", canGoBack: false, canGoForward: true });
      fireEvent.click(screen.getByRole("button", { name: "Go forward" }));

      expect(mockInvoke).toHaveBeenCalledWith("preview_navigate", { id: "s1", gen: openGen, back: false });
    });

    it("does not regress Reload / URL entry when navigation state has been reported", async () => {
      const onOpenUrl = vi.fn();
      render(<PreviewPaneBody {...baseProps} onOpenUrl={onOpenUrl} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );
      emitNavigated({ id: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: true });

      fireEvent.click(screen.getByRole("button", { name: /reload preview/i }));
      expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:5173/page2");
    });
  });

  describe("remote (SSH) workspace", () => {
    it("opens an SSH forward and passes the forwarded local url to preview_open, not the raw remote url", async () => {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "preview_ssh_forward_open") return Promise.resolve(15000);
        return Promise.resolve(undefined);
      });
      render(<PreviewPaneBody {...baseProps} remoteHost="myhost" url="http://localhost:5173" />);

      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", {
        id: "s1",
        host: "myhost",
        remotePort: 5173,
      });
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith(
          "preview_open",
          expect.objectContaining({ url: "http://127.0.0.1:15000" }),
        ),
      );
    });

    it("never calls preview_open for a local (non-remote) url — regression guard for the forwarding branch", () => {
      render(<PreviewPaneBody {...baseProps} remoteHost={undefined} url="http://localhost:5173" />);
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ url: "http://localhost:5173" }),
      );
      expect(mockInvoke).not.toHaveBeenCalledWith("preview_ssh_forward_open", expect.anything());
    });

    it("shows a forward error banner and never calls preview_open when the forward fails", async () => {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "preview_ssh_forward_open") return Promise.reject("connection refused");
        return Promise.resolve(undefined);
      });
      render(<PreviewPaneBody {...baseProps} remoteHost="myhost" url="http://localhost:5173" />);

      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("connection refused"));
      expect(mockInvoke).not.toHaveBeenCalledWith("preview_open", expect.anything());
    });

    it("closes the SSH forward on unmount", async () => {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "preview_ssh_forward_open") return Promise.resolve(15000);
        return Promise.resolve(undefined);
      });
      const { unmount } = render(
        <PreviewPaneBody {...baseProps} remoteHost="myhost" url="http://localhost:5173" />,
      );
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", expect.anything()),
      );
      unmount();
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "s1" }),
      );
    });

    it("dismisses the forward error banner when dismiss is clicked", async () => {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "preview_ssh_forward_open") return Promise.reject("connection refused");
        return Promise.resolve(undefined);
      });
      render(<PreviewPaneBody {...baseProps} remoteHost="myhost" url="http://localhost:5173" />);
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("connection refused"));

      fireEvent.click(screen.getByRole("button", { name: /dismiss error/i }));
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("opens the forwarded (not raw) url in the default browser", async () => {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "preview_ssh_forward_open") return Promise.resolve(15000);
        return Promise.resolve(undefined);
      });
      render(<PreviewPaneBody {...baseProps} remoteHost="myhost" url="http://localhost:5173" />);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /open in default browser/i })).toBeInTheDocument(),
      );
      fireEvent.click(screen.getByRole("button", { name: /open in default browser/i }));
      expect(mockOpenUrl).toHaveBeenCalledWith("http://127.0.0.1:15000");
    });
  });

  describe("multiple panes in the same workspace", () => {
    it("scopes preview_open by paneId, not workspaceId — two panes sharing a workspaceId open distinct ids", () => {
      render(<PreviewPaneBody {...baseProps} paneId="pane-a" />);
      render(<PreviewPaneBody {...baseProps} paneId="pane-b" />);

      const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
      const openedIds = openCalls.map(([, args]) => (args as { id: string }).id);
      expect(openedIds).toContain("pane-a");
      expect(openedIds).toContain("pane-b");
      expect(new Set(openedIds).size).toBe(openedIds.length);
    });

    it("closing one pane only calls preview_close for its own paneId, not the other pane's", () => {
      const { unmount: unmountA } = render(<PreviewPaneBody {...baseProps} paneId="pane-a" />);
      render(<PreviewPaneBody {...baseProps} paneId="pane-b" />);

      unmountA();

      const closeCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_close");
      expect(closeCalls).toHaveLength(1);
      expect((closeCalls[0][1] as { id: string }).id).toBe("pane-a");
    });

    it("scopes preview_ssh_forward_open/close by paneId for two remote panes in the same workspace", async () => {
      mockInvoke.mockImplementation((cmd: string) => {
        if (cmd === "preview_ssh_forward_open") return Promise.resolve(15000);
        return Promise.resolve(undefined);
      });
      const { unmount: unmountA } = render(
        <PreviewPaneBody {...baseProps} paneId="pane-a" remoteHost="myhost" url="http://localhost:5173" />,
      );
      render(<PreviewPaneBody {...baseProps} paneId="pane-b" remoteHost="myhost" url="http://localhost:5173" />);

      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", {
        id: "pane-a",
        host: "myhost",
        remotePort: 5173,
      });
      expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_open", {
        id: "pane-b",
        host: "myhost",
        remotePort: 5173,
      });

      unmountA();
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_ssh_forward_close", { id: "pane-a" }),
      );
      expect(mockInvoke).not.toHaveBeenCalledWith("preview_ssh_forward_close", { id: "pane-b" });
    });
  });
});
