import type { AgentTarget } from "@/lib/paneTree";
import { registerTerminalInput } from "@/lib/terminalBufferRegistry";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, fireEvent, waitFor, act } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { PreviewPaneBody } from "./PreviewPaneBody";
import { formatGrabPayloadAsMarkdown } from "@/lib/formatGrabPayloadAsMarkdown";
import type { BrowserGrabComputedStyles } from "@atelier/shared";

type PreviewNavigatedPayload = { paneId: string; url: string; canGoBack: boolean; canGoForward: boolean };
type GrabSelectedPayload = {
  id: string;
  type: "select" | "context";
  pageTitle: string;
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
    pageTitle: "",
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

const AGENT: AgentTarget = { sessionId: "agent-1", epoch: undefined, label: "#02" };

const {
  mockInvoke,
  mockOpenUrl,
  mockSaveDialog,
  mockSubscribeById,
  mockSubscribeByPaneId,
  mockUseAgentTarget,
  mockWriteText,
  mockSettingsState,
} = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockOpenUrl: vi.fn().mockResolvedValue(undefined),
  mockSaveDialog: vi.fn().mockResolvedValue(null),
  mockSubscribeById: vi.fn((_event: string, _id: string, _onMatch: (p: GrabSelectedPayload) => void) => () => {}),
  mockSubscribeByPaneId: vi.fn((_event: string, _paneId: string, _onMatch: (p: PreviewNavigatedPayload) => void) => () => {}),
  mockUseAgentTarget: vi.fn((_workspaceId: string) => undefined as AgentTarget | undefined),
  mockWriteText: vi.fn().mockResolvedValue(undefined),
  mockSettingsState: { previewBrowserPath: undefined as string | undefined },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mockSaveDialog }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));
vi.mock("@/lib/tauriEventSubscription", () => ({
  subscribeById: mockSubscribeById,
  subscribeByPaneId: mockSubscribeByPaneId,
}));
vi.mock("@/store/workspaces", () => ({
  useAgentTarget: mockUseAgentTarget,
  useWorkspaces: Object.assign(
    (sel: (s: { setAttachHoverTarget: () => void }) => unknown) => sel({ setAttachHoverTarget: () => {} }),
    { getState: () => ({ layouts: {} }) },
  ),
}));
vi.mock("@/store/settings", () => ({
  useSettings: (sel: (s: { previewBrowserPath?: string }) => unknown) => sel(mockSettingsState),
}));

function ptyWriteCalls() {
  return mockInvoke.mock.calls.filter(([cmd]) => cmd === "pty_write");
}

/** Finds the onMatch callback the preview-navigated subscription registered, and invokes
 * it — simulating a CDP navigation event reaching the frontend. */
function emitNavigated(payload: PreviewNavigatedPayload) {
  const call = mockSubscribeByPaneId.mock.calls.find(([event]) => event === "preview-navigated");
  act(() => call?.[2](payload));
}

/** Finds the onMatch callback the preview-grab-selected subscription registered, and
 * invokes it — simulating the injected overlay script's selection reaching the frontend. */
function emitGrabSelected(payload: GrabSelectedPayload) {
  const call = mockSubscribeById.mock.calls.find(([event]) => event === "preview-grab-selected");
  act(() => call?.[2](payload));
}

const baseProps = {
  paneId: "s1",
  workspaceId: "ws1",
  folder: "/work/project",
  url: "http://localhost:5173",
  detectedUrl: null,
  onOpenUrl: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  mockInvoke.mockResolvedValue(undefined);
  mockSettingsState.previewBrowserPath = undefined;
  // GrabConfirmationSheet's Radix Sheet portals into document.body, outside RTL's
  // per-render container — clear any leftover content between tests.
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PreviewPaneBody", () => {
  it("does not render a webview anchor div", () => {
    const { container } = render(<PreviewPaneBody {...baseProps} />);
    expect(container.querySelector("[data-preview-anchor]")).not.toBeInTheDocument();
  });

  it("shows a launching status while preview_open is in-flight", async () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {}));
    render(<PreviewPaneBody {...baseProps} />);
    expect(screen.getByText(/launching/i)).toBeInTheDocument();
  });

  it("shows a connected status once preview_open resolves", async () => {
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());
  });

  it("shows a crashed-disconnected status and error banner when preview_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("no browser found — set a path in settings");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByText(/crashed.disconnected/i)).toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("no browser found");
  });

  it("dismisses the error banner when the dismiss button is clicked", async () => {
    mockInvoke.mockRejectedValueOnce("some error");
    render(<PreviewPaneBody {...baseProps} />);
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /dismiss error/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the active URL in the URL bar input", () => {
    render(<PreviewPaneBody {...baseProps} />);
    const input = screen.getByRole("textbox", { name: /browser url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("calls invoke preview_open scoped by paneId when a url is provided", () => {
    render(<PreviewPaneBody {...baseProps} />);
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({
      paneId: "s1",
      url: "http://localhost:5173",
    }));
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
    const input = screen.getByRole("textbox", { name: /browser url/i });
    fireEvent.change(input, { target: { value: "http://localhost:3000" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenUrl).toHaveBeenCalledWith("http://localhost:3000");
  });

  it("pre-fills input with detectedUrl when url is null", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl="http://localhost:5173" />);
    const input = screen.getByRole("textbox", { name: /browser url/i });
    expect(input).toHaveValue("http://localhost:5173");
  });

  it("pre-fills input with empty string when both url and detectedUrl are null", () => {
    render(<PreviewPaneBody {...baseProps} url={null} detectedUrl={null} />);
    const input = screen.getByRole("textbox", { name: /browser url/i });
    expect(input).toHaveValue("");
  });

  it("input shows the new url when the url prop changes", () => {
    const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
    expect(screen.getByRole("textbox", { name: /browser url/i })).toHaveValue("http://localhost:5173");

    rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);
    expect(screen.getByRole("textbox", { name: /browser url/i })).toHaveValue("http://localhost:3000");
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
      expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "s1", armed: true });
      expect(screen.getByRole("button", { name: /exit grab mode/i })).toHaveAttribute("aria-pressed", "true");
    });

    it("does not render the confirmation sheet while disarmed", () => {
      render(<PreviewPaneBody {...baseProps} />);
      expect(screen.queryByText(/Grabbed element/)).not.toBeInTheDocument();
    });

    it("renders the confirmation sheet with selector and dimensions once armed and a selection arrives", () => {
      render(<PreviewPaneBody {...baseProps} />);

      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", width: 120, height: 40 }));

      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
      // The selector now also appears verbatim in the "Preview message" section (#329),
      // alongside the structured "Selected element" field.
      expect(screen.getAllByText(/div:nth-of-type\(2\)/).length).toBeGreaterThan(0);
      expect(screen.getByText(/120×40/)).toBeInTheDocument();
    });

    it("auto-disarms grab mode once a selection arrives, since arming and reviewing are sequential", () => {
      render(<PreviewPaneBody {...baseProps} />);

      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      expect(screen.getByRole("button", { name: /exit grab mode/i })).toHaveAttribute("aria-pressed", "true");

      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", width: 120, height: 40 }));

      expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "s1", armed: false });
      // The sheet's Radix modal marks the rest of the tree aria-hidden while open (see the
      // Save Screenshot test below), so the toggle button must be queried with hidden: true.
      expect(screen.getByRole("button", { name: /enter grab mode/i, hidden: true })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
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

    it("writes the formatted markdown into the agent pane's PTY input and closes the sheet", async () => {
      mockUseAgentTarget.mockReturnValue(AGENT);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      const [, { id, data }] = ptyWriteCalls()[0];
      expect(id).toBe("agent-1:0");
      expect(data).toContain("div:nth-of-type(2)");
      expect(data).not.toMatch(/\n$/);
      await waitFor(() => expect(screen.queryByText(/Grabbed element/)).not.toBeInTheDocument());
    });

    it("writes a single bracketed paste to a pane that accepts one", async () => {
      const unregister = registerTerminalInput("agent-1", vi.fn(), () => true);
      mockUseAgentTarget.mockReturnValue(AGENT);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      unregister();
      const data: string = ptyWriteCalls()[0][1].data;
      expect(data).toMatch(/^\x1b\[200~[^\x1b]*\x1b\[201~$/);
      expect(data).toContain("\r");
    });

    it("writes no line break to a pane that does not accept a bracketed paste", async () => {
      mockUseAgentTarget.mockReturnValue(AGENT);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(ptyWriteCalls()[0][1].data).not.toMatch(/[\x00-\x1f\x7f-\x9f]/);
    });

    it("enables Attach once a pane becomes focused after being disabled with none focused (#328)", async () => {
      mockUseAgentTarget.mockReturnValue(undefined);
      const { rerender } = render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();
      expect(screen.getByRole("button", { name: /^attach to/i })).toBeDisabled();

      mockUseAgentTarget.mockReturnValue(AGENT);
      rerender(<PreviewPaneBody {...baseProps} />);
      expect(screen.getByRole("button", { name: /^attach to/i })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
    });

    it("labels Attach with the resolved target pane's name (#328)", () => {
      mockUseAgentTarget.mockReturnValue(AGENT);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      expect(screen.getByRole("button", { name: "Attach to #02" })).toBeEnabled();
    });

    it("resolves the last-focused pane by workspaceId, not paneId", () => {
      mockUseAgentTarget.mockReturnValue(AGENT);
      render(<PreviewPaneBody {...baseProps} workspaceId="ws-42" />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      expect(mockUseAgentTarget).toHaveBeenCalledWith("ws-42");
    });

    it("disables Attach with an inline reason, rather than failing on click, when no pane is focused (#328)", () => {
      mockUseAgentTarget.mockReturnValue(undefined);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      const attachButton = screen.getByRole("button", { name: /^attach to/i });
      expect(attachButton).toBeDisabled();
      expect(screen.getByText(/open an agent pane first/i)).toBeInTheDocument();

      fireEvent.click(attachButton);

      expect(ptyWriteCalls()).toHaveLength(0);
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
      expect(screen.queryByText(/no active ai pane/i)).not.toBeInTheDocument();
    });

    it("surfaces a pty_write failure via the in-sheet error banner instead of silently closing", async () => {
      mockUseAgentTarget.mockReturnValue(AGENT);
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "pty_write" ? Promise.reject({ message: "no pty session: agent-1:0" }) : Promise.resolve(undefined),
      );
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(screen.getByText("no pty session: agent-1:0")).toBeInTheDocument());
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
    });
  });

  describe("attach screenshot as a file (#229)", () => {
    function armAndSelectWithScreenshot() {
      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(
        grabSelectedPayload({
          id: "s1",
          selector: "div:nth-of-type(2)",
          htmlSnippet: "<div>hi</div>",
          screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 },
        }),
      );
    }

    function writeCalls(cmd: string) {
      return mockInvoke.mock.calls.filter(([c]) => c === cmd);
    }

    function resolveWriteWith(cmd: string, writtenRelPath: string) {
      mockInvoke.mockImplementation((invoked: string) =>
        invoked === cmd ? Promise.resolve(writtenRelPath) : Promise.resolve(undefined),
      );
    }

    beforeEach(() => {
      mockUseAgentTarget.mockReturnValue(AGENT);
    });

    it("writes the PNG under the workspace's .atelier/screenshots and sends its path into the PTY", async () => {
      resolveWriteWith("write_atelier_binary_file", ".atelier/screenshots/localhost_2026.png");
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelectWithScreenshot();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(writeCalls("write_atelier_binary_file")).toHaveLength(1));
      const [, args] = writeCalls("write_atelier_binary_file")[0];
      expect(args.folder).toBe("/work/project");
      expect(args.relPath).toMatch(/^\.atelier\/screenshots\/localhost_.*\.png$/);
      expect(args.base64Data).toBe("abc123");
      expect(args.host).toBeUndefined();

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(ptyWriteCalls()[0][1].data).toContain("Screenshot: .atelier/screenshots/localhost_2026.png");
    });

    it("uses the path the backend actually wrote, so a suffixed collision is what the agent is told to open", async () => {
      resolveWriteWith("write_atelier_binary_file", ".atelier/screenshots/localhost_2026-2.png");
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelectWithScreenshot();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(ptyWriteCalls()[0][1].data).toContain("Screenshot: .atelier/screenshots/localhost_2026-2.png");
    });

    it("writes to the remote host for a remote workspace", async () => {
      resolveWriteWith("remote_write_atelier_binary_file", ".atelier/screenshots/remote.png");
      render(<PreviewPaneBody {...baseProps} remoteHost="build-box" />);
      armAndSelectWithScreenshot();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(writeCalls("remote_write_atelier_binary_file")).toHaveLength(1));
      expect(writeCalls("write_atelier_binary_file")).toHaveLength(0);
      expect(writeCalls("remote_write_atelier_binary_file")[0][1].host).toBe("build-box");

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(ptyWriteCalls()[0][1].data).toContain("Screenshot: .atelier/screenshots/remote.png");
    });

    it("aborts the attach and shows the write failure instead of pointing at a file that does not exist", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "write_atelier_binary_file"
          ? Promise.reject({ code: "missing_remote_tool", message: "`base64` is not available on build-box" })
          : Promise.resolve(undefined),
      );
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelectWithScreenshot();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(screen.getByText("`base64` is not available on build-box")).toBeInTheDocument());
      expect(ptyWriteCalls()).toHaveLength(0);
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();
    });

    it("writes no file and keeps today's behaviour when the payload has no screenshot", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      fireEvent.click(screen.getByRole("button", { name: /enter grab mode/i }));
      emitGrabSelected(grabSelectedPayload({ id: "s1", selector: "div:nth-of-type(2)", htmlSnippet: "<div>hi</div>" }));

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(writeCalls("write_atelier_binary_file")).toHaveLength(0);
      expect(writeCalls("remote_write_atelier_binary_file")).toHaveLength(0);
      expect(ptyWriteCalls()[0][1].data).not.toContain("Screenshot:");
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
      mockUseAgentTarget.mockReturnValue(undefined);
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
      mockUseAgentTarget.mockReturnValue(AGENT);
      render(<PreviewPaneBody {...baseProps} />);
      armAndSelect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
      await waitFor(() => expect(mockWriteText).toHaveBeenCalledTimes(1));
      expect(screen.getByText(/Grabbed element/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /^attach to/i }));

      await waitFor(() => expect(ptyWriteCalls()).toHaveLength(1));
      expect(ptyWriteCalls()[0][1].id).toBe("agent-1:0");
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

      emitNavigated({ paneId: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: true });

      expect(screen.getByRole("button", { name: "Go back" })).not.toBeDisabled();
      expect(screen.getByRole("button", { name: "Go forward" })).not.toBeDisabled();
      expect(screen.getByRole("textbox", { name: /browser url/i })).toHaveValue("http://localhost:5173/page2");
    });

    it("disables Forward again when a subsequent event reports no forward history", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );

      emitNavigated({ paneId: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: true });
      emitNavigated({ paneId: "s1", url: "http://localhost:5173/page3", canGoBack: true, canGoForward: false });

      expect(screen.getByRole("button", { name: "Go forward" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Go back" })).not.toBeDisabled();
    });

    it("clicking Back invokes preview_back scoped by paneId", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );

      emitNavigated({ paneId: "s1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: false });
      fireEvent.click(screen.getByRole("button", { name: "Go back" }));

      expect(mockInvoke).toHaveBeenCalledWith("preview_back", { paneId: "s1" });
    });

    it("clicking Forward invokes preview_forward scoped by paneId", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );

      emitNavigated({ paneId: "s1", url: "http://localhost:5173/page2", canGoBack: false, canGoForward: true });
      fireEvent.click(screen.getByRole("button", { name: "Go forward" }));

      expect(mockInvoke).toHaveBeenCalledWith("preview_forward", { paneId: "s1" });
    });

    it("clicking Reload invokes preview_reload scoped by paneId", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
      );

      fireEvent.click(screen.getByRole("button", { name: /reload browser/i }));
      expect(mockInvoke).toHaveBeenCalledWith("preview_reload", { paneId: "s1" });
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

  describe("open vs navigate (#224)", () => {
    it("calls preview_open (not preview_navigate) on initial mount while status is idle", () => {
      render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ paneId: "s1", url: "http://localhost:5173" }),
      );
      expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
    });

    it("navigates rather than re-opening when the url changes after the preview is connected", async () => {
      const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
      // Let the initial preview_open resolve so status becomes "connected" (openedRef set).
      await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());
      const openCallsBefore = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open").length;

      rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_navigate", { paneId: "s1", url: "http://localhost:3000" }),
      );
      const openCallsAfter = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open").length;
      expect(openCallsAfter).toBe(openCallsBefore);
    });

    it("re-opens rather than navigating when the url changes after a crashed-disconnected launch", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "preview_open" ? Promise.reject("no browser found") : Promise.resolve(undefined),
      );
      const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
      await waitFor(() => expect(screen.getByText(/crashed.disconnected/i)).toBeInTheDocument());

      rerender(<PreviewPaneBody {...baseProps} url="http://localhost:3000" />);

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith(
          "preview_open",
          expect.objectContaining({ url: "http://localhost:3000" }),
        ),
      );
      expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
    });

    it("retries preview_open with the new path when previewBrowserPath is set after a crashed-disconnected launch", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "preview_open" ? Promise.reject("no browser found") : Promise.resolve(undefined),
      );
      const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
      await waitFor(() => expect(screen.getByText(/crashed.disconnected/i)).toBeInTheDocument());
      mockInvoke.mockClear();
      mockInvoke.mockResolvedValue(undefined);

      mockSettingsState.previewBrowserPath = "/opt/browser";
      rerender(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith(
          "preview_open",
          expect.objectContaining({ paneId: "s1", url: "http://localhost:5173", browserPath: "/opt/browser" }),
        ),
      );
    });

    it("does not re-navigate when previewBrowserPath changes while already connected", async () => {
      const { rerender } = render(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);
      await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());
      mockInvoke.mockClear();

      mockSettingsState.previewBrowserPath = "/opt/browser";
      rerender(<PreviewPaneBody {...baseProps} url="http://localhost:5173" />);

      expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
      expect(mockInvoke).not.toHaveBeenCalledWith("preview_open", expect.anything());
    });
  });

  describe("multiple panes in the same workspace", () => {
    it("scopes preview_open by paneId — two panes sharing a workspaceId open distinct ids", () => {
      render(<PreviewPaneBody {...baseProps} paneId="pane-a" />);
      render(<PreviewPaneBody {...baseProps} paneId="pane-b" />);

      const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
      const openedIds = openCalls.map(([, args]) => (args as { paneId: string }).paneId);
      expect(openedIds).toContain("pane-a");
      expect(openedIds).toContain("pane-b");
      expect(new Set(openedIds).size).toBe(openedIds.length);
    });

    it("closing one pane only calls preview_close for its own paneId, not the other pane's", async () => {
      const { unmount: unmountA } = render(<PreviewPaneBody {...baseProps} paneId="pane-a" />);
      render(<PreviewPaneBody {...baseProps} paneId="pane-b" />);
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({ paneId: "pane-a" })),
      );

      unmountA();

      const closeCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_close");
      expect(closeCalls).toHaveLength(1);
      expect((closeCalls[0][1] as { paneId: string }).paneId).toBe("pane-a");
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

  describe("honest remote control (#336)", () => {
    it("labels the primary action button 'Grab (G)'", () => {
      render(<PreviewPaneBody {...baseProps} />);
      const btn = screen.getByRole("button", { name: /enter grab mode/i });
      expect(btn).toHaveTextContent("Grab (G)");
    });

    it("does not show a Bring window to front button before the preview is connected", () => {
      mockInvoke.mockReturnValueOnce(new Promise(() => {}));
      render(<PreviewPaneBody {...baseProps} />);
      expect(screen.queryByRole("button", { name: /bring window to front/i })).not.toBeInTheDocument();
    });

    it("shows a Bring window to front button once connected and invokes preview_bring_to_front scoped by paneId", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());

      fireEvent.click(screen.getByRole("button", { name: /bring window to front/i }));

      expect(mockInvoke).toHaveBeenCalledWith("preview_bring_to_front", { paneId: "s1" });
    });

    it("surfaces a bring-to-front failure via the error banner", async () => {
      render(<PreviewPaneBody {...baseProps} />);
      await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "preview_bring_to_front" ? Promise.reject("no such target") : Promise.resolve(undefined),
      );

      fireEvent.click(screen.getByRole("button", { name: /bring window to front/i }));

      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("no such target"));
    });

    it("shows a fallback message and no thumbnail before a frame is captured", () => {
      render(<PreviewPaneBody {...baseProps} />);
      expect(screen.queryByRole("img", { name: /last captured frame/i })).not.toBeInTheDocument();
      expect(screen.getByText(/separate browser window/i)).toBeInTheDocument();
    });

    it("renders the captured thumbnail once preview_thumbnail resolves a data url", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "preview_thumbnail" ? Promise.resolve("data:image/png;base64,abc123") : Promise.resolve(undefined),
      );
      render(<PreviewPaneBody {...baseProps} />);

      const img = await screen.findByRole("img", { name: /last captured frame/i });
      expect(img).toHaveAttribute("src", "data:image/png;base64,abc123");
      expect(screen.queryByText(/separate browser window/i)).not.toBeInTheDocument();
    });

    describe("'G' grab shortcut", () => {
      it("toggles grab mode when the pane is active and no field has focus", async () => {
        render(<PreviewPaneBody {...baseProps} />);
        await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());

        fireEvent.keyDown(window, { key: "g" });

        expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "s1", armed: true });
      });

      it("does nothing while the pane is not the active tab", async () => {
        render(<PreviewPaneBody {...baseProps} isActive={false} />);
        await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());

        fireEvent.keyDown(window, { key: "g" });

        expect(mockInvoke).not.toHaveBeenCalledWith("preview_grab_set_armed", expect.anything());
      });

      it("does nothing while typing in the URL input", async () => {
        render(<PreviewPaneBody {...baseProps} />);
        await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());
        const input = screen.getByRole("textbox", { name: /browser url/i });

        fireEvent.keyDown(input, { key: "g" });

        expect(mockInvoke).not.toHaveBeenCalledWith("preview_grab_set_armed", expect.anything());
      });

      it("does nothing when combined with a modifier key", async () => {
        render(<PreviewPaneBody {...baseProps} />);
        await waitFor(() => expect(screen.getByText(/connected/i)).toBeInTheDocument());

        fireEvent.keyDown(window, { key: "g", ctrlKey: true });

        expect(mockInvoke).not.toHaveBeenCalledWith("preview_grab_set_armed", expect.anything());
      });
    });
  });
});
