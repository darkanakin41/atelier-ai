import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { screen, fireEvent, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { GRAB_BUDGET } from "@atelier/shared";
import { GrabConfirmationSheet } from "./GrabConfirmationSheet";
import type { GrabSelection } from "@/lib/usePreviewGrabMode";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const saveDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: saveDialog }));

const writeImage = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeImage }));

// jsdom has no canvas 2D implementation, so the real compositor cannot run here; the burn-in
// itself is covered by compositeMarkup.test.ts.
const compositeAnnotatedPng = vi.hoisted(() => vi.fn());
vi.mock("@/lib/compositeMarkup", () => ({ compositeAnnotatedPng }));

const setAttachHoverTarget = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { setAttachHoverTarget: typeof setAttachHoverTarget }) => unknown) =>
    sel({ setAttachHoverTarget }),
}));

beforeAll(() => {
  // jsdom lacks these APIs that Radix Select relies on for pointer interaction.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const baseComputedStyles = {
  display: "flex",
  position: "static",
  width: "10px",
  height: "20px",
  margin: "0px",
  padding: "0px",
  color: "rgb(0,0,0)",
  backgroundColor: "rgb(255,255,255)",
  border: "0px",
  borderRadius: "0px",
  fontFamily: "sans-serif",
  fontSize: "14px",
  fontWeight: "400",
  lineHeight: "20px",
  textAlign: "left",
  zIndex: "auto",
};

function baseSelection(overrides: Partial<GrabSelection> = {}): GrabSelection {
  return {
    type: "select",
    pageTitle: "",
    selector: "div.card > button",
    domPath: "div.card > button",
    classes: ["card", "primary"],
    accessibility: { role: "button", accessibleName: "Submit form" },
    computedStyles: baseComputedStyles,
    htmlSnippet: "<button class=\"card primary\">Submit</button>",
    textSnippet: "Submit",
    nearbyText: ["Are you sure?", "Discard changes?"],
    reactComponentName: "SubmitButton",
    reactSourceFile: "src/SubmitButton.tsx:12",
    x: 10,
    y: 20,
    width: 120,
    height: 40,
    screenshot: null,
    ...overrides,
  };
}

const pageContext = { url: "http://localhost:5173/form", title: "Checkout" };

function renderSheet(overrides: Partial<React.ComponentProps<typeof GrabConfirmationSheet>> = {}) {
  const onOpenChange = vi.fn();
  const onCopy = vi.fn();
  const onAttach = vi.fn();
  const onError = vi.fn();
  const utils = render(
    <GrabConfirmationSheet
      open
      onOpenChange={onOpenChange}
      selection={baseSelection()}
      pageContext={pageContext}
      onCopy={onCopy}
      onAttach={onAttach}
      attachTargetPtyId="pty-1"
      attachTargetLabel={null}
      onError={onError}
      {...overrides}
    />,
  );
  return { ...utils, onOpenChange, onCopy, onAttach, onError };
}

describe("GrabConfirmationSheet", () => {
  beforeEach(() => {
    invoke.mockReset();
    saveDialog.mockReset();
    writeImage.mockReset();
    compositeAnnotatedPng.mockReset();
    compositeAnnotatedPng.mockImplementation((dataUrl: string) => Promise.resolve(dataUrl));
  });

  it("renders the page url/title, selector, dimensions, and HTML snippet as escaped text", () => {
    renderSheet();
    expect(screen.getByText("Checkout")).toBeInTheDocument();
    expect(screen.getByText("http://localhost:5173/form")).toBeInTheDocument();
    expect(screen.getByText("div.card > button")).toBeInTheDocument();
    expect(screen.getByText(/120×40/)).toBeInTheDocument();
    expect(screen.getByText('<button class="card primary">Submit</button>')).toBeInTheDocument();
  });

  it("falls back to the url as the page heading and hides the duplicate url line when title is empty", () => {
    renderSheet({ pageContext: { url: "http://localhost:5173/form", title: "" } });
    expect(screen.getAllByText("http://localhost:5173/form")).toHaveLength(1);
  });

  it("renders the detected React component name and source file", () => {
    renderSheet();
    expect(screen.getByText(/component: SubmitButton \(src\/SubmitButton\.tsx:12\)/)).toBeInTheDocument();
  });

  it("omits the component line when no React component was detected", () => {
    renderSheet({ selection: baseSelection({ reactComponentName: null, reactSourceFile: null }) });
    expect(screen.queryByText(/component:/i)).not.toBeInTheDocument();
  });

  it("omits the component line when a source file is known but no component name was detected", () => {
    renderSheet({ selection: baseSelection({ reactComponentName: null, reactSourceFile: "src/SubmitButton.tsx:12" }) });
    expect(screen.queryByText(/component:/i)).not.toBeInTheDocument();
  });

  it("renders computed styles in a collapsible block", () => {
    renderSheet();
    expect(screen.getByText("Computed styles")).toBeInTheDocument();
    expect(screen.getByText("display: flex")).toBeInTheDocument();
    expect(screen.getByText("zIndex: auto")).toBeInTheDocument();
  });

  it("renders nearby text entries", () => {
    renderSheet();
    expect(screen.getByText("Are you sure?")).toBeInTheDocument();
    expect(screen.getByText("Discard changes?")).toBeInTheDocument();
  });

  it("never renders htmlSnippet as parsed HTML — it stays as literal escaped text", () => {
    renderSheet({
      selection: baseSelection({ htmlSnippet: '<img src=x onerror="window.__pwned = true">' }),
    });
    expect(screen.getByText('<img src=x onerror="window.__pwned = true">')).toBeInTheDocument();
    expect(document.querySelector('img[src="x"]')).not.toBeInTheDocument();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
  });

  it("renders a valid screenshot as an img", () => {
    renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    const img = screen.getByRole("img", { name: /captured screenshot/i });
    expect(img).toHaveAttribute("src", "data:image/png;base64,abc123");
  });

  it("omits the screenshot image when the dataUrl does not validate", () => {
    renderSheet({
      selection: baseSelection({
        screenshot: { dataUrl: "data:text/html,<script>alert(1)</script>", byteSize: 10 },
      }),
    });
    expect(screen.queryByRole("img", { name: /captured screenshot/i })).not.toBeInTheDocument();
  });

  it("omits the screenshot image when there is none", () => {
    renderSheet({ selection: baseSelection({ screenshot: null }) });
    expect(screen.queryByRole("img", { name: /captured screenshot/i })).not.toBeInTheDocument();
  });

  it("defaults intent to change and priority to suggestion", () => {
    renderSheet();
    expect(screen.getByRole("combobox", { name: /intent/i })).toHaveTextContent("Change");
    expect(screen.getByRole("combobox", { name: /priority/i })).toHaveTextContent("Suggestion");
  });

  it("Copy and Attach are enabled by default (sensible defaults, no forced extra interaction)", () => {
    renderSheet();
    expect(screen.getByRole("button", { name: /^copy$/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /attach to ai/i })).toBeEnabled();
  });

  it("calls onCopy with the assembled payload when Copy is clicked", async () => {
    const { onCopy } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    await waitFor(() => expect(onCopy).toHaveBeenCalledTimes(1));
    const payload = onCopy.mock.calls[0][0];
    expect(payload.target.selector).toBe("div.card > button");
    expect(payload.intent).toBe("change");
    expect(payload.priority).toBe("suggestion");
    expect(payload.pageContext).toEqual(pageContext);
  });

  it("clears a banner left over from an earlier failure before Copy delivers", async () => {
    const onDismissError = vi.fn();
    const { onCopy } = renderSheet({ error: "clipboard unavailable", onDismissError });
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    await waitFor(() => expect(onCopy).toHaveBeenCalled());
    expect(onDismissError.mock.invocationCallOrder[0]).toBeLessThan(onCopy.mock.invocationCallOrder[0]);
  });

  it("calls onAttach with the assembled payload when Attach to AI is clicked", async () => {
    const { onAttach } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));
    await waitFor(() => expect(onAttach).toHaveBeenCalledTimes(1));
    expect(onAttach.mock.calls[0][0].target.selector).toBe("div.card > button");
  });

  it("includes the typed comment in the assembled payload", async () => {
    const { onCopy } = renderSheet();
    fireEvent.change(screen.getByRole("textbox", { name: /comment/i }), { target: { value: "please fix the spacing" } });
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    await waitFor(() => expect(onCopy).toHaveBeenCalled());
    expect(onCopy.mock.calls[0][0].userComment).toBe("please fix the spacing");
  });

  it("calls onOpenChange(false) when Cancel is clicked", () => {
    const { onOpenChange } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not call onCopy/onAttach when Cancel is clicked", async () => {
    const { onCopy, onAttach } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    await Promise.resolve();
    expect(onCopy).not.toHaveBeenCalled();
    expect(onAttach).not.toHaveBeenCalled();
  });

  it("renders nothing visible when closed", () => {
    renderSheet({ open: false });
    expect(screen.queryByText("Grabbed element")).not.toBeInTheDocument();
  });

  it("disables Copy and Attach when the assembled payload fails validation", () => {
    renderSheet();
    fireEvent.change(screen.getByRole("textbox", { name: /comment/i }), {
      target: { value: "x".repeat(5000) },
    });
    expect(screen.getByRole("button", { name: /^copy$/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /attach to ai/i })).toBeDisabled();
  });

  it("includes a selected intent and priority in the assembled payload", async () => {
    const { onCopy } = renderSheet();
    fireEvent.click(screen.getByRole("combobox", { name: /intent/i }));
    fireEvent.click(screen.getByRole("option", { name: "Fix" }));
    fireEvent.click(screen.getByRole("combobox", { name: /priority/i }));
    fireEvent.click(screen.getByRole("option", { name: "Blocking" }));
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    await waitFor(() => expect(onCopy).toHaveBeenCalled());
    expect(onCopy.mock.calls[0][0].intent).toBe("fix");
    expect(onCopy.mock.calls[0][0].priority).toBe("blocking");
  });

  it("resets intent, priority, and comment when a new selection arrives", () => {
    const { rerender } = renderSheet();
    fireEvent.change(screen.getByRole("textbox", { name: /comment/i }), { target: { value: "notes on element A" } });
    fireEvent.click(screen.getByRole("combobox", { name: /intent/i }));
    fireEvent.click(screen.getByRole("option", { name: "Fix" }));
    expect(screen.getByRole("textbox", { name: /comment/i })).toHaveValue("notes on element A");

    rerender(
      <GrabConfirmationSheet
        open
        onOpenChange={vi.fn()}
        selection={baseSelection({ selector: "div.card > button.other" })}
        pageContext={pageContext}
        onCopy={vi.fn()}
        onAttach={vi.fn()}
      />,
    );

    expect(screen.getByRole("textbox", { name: /comment/i })).toHaveValue("");
    expect(screen.getByRole("combobox", { name: /intent/i })).toHaveTextContent("Change");
  });

  it("disables Save Screenshot when there is no screenshot", () => {
    renderSheet({ selection: baseSelection({ screenshot: null }) });
    expect(screen.getByRole("button", { name: /save screenshot/i })).toBeDisabled();
  });

  it("disables Save Screenshot when the screenshot fails validation", () => {
    renderSheet({
      selection: baseSelection({
        screenshot: { dataUrl: "data:text/html,<script>alert(1)</script>", byteSize: 10 },
      }),
    });
    expect(screen.getByRole("button", { name: /save screenshot/i })).toBeDisabled();
  });

  it("enables Save Screenshot when a valid screenshot is present", () => {
    renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    expect(screen.getByRole("button", { name: /save screenshot/i })).toBeEnabled();
  });

  it("writes the decoded screenshot bytes to the chosen path and shows no error", async () => {
    saveDialog.mockResolvedValue("/tmp/shot.png");
    invoke.mockResolvedValue(undefined);
    const { onError } = renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith("write_binary_file", { path: "/tmp/shot.png", base64Data: "abc123" });
    expect(onError).not.toHaveBeenCalled();
  });

  it("clears a banner left over from an earlier failure once the write succeeds", async () => {
    saveDialog.mockResolvedValue("/tmp/shot.png");
    invoke.mockResolvedValue(undefined);
    const onDismissError = vi.fn();
    renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
      error: "disk full",
      onDismissError,
    });
    fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
    await waitFor(() => expect(onDismissError).toHaveBeenCalledTimes(1));
  });

  it("passes a sensible default filename derived from the page URL to the save dialog", () => {
    saveDialog.mockResolvedValue(null);
    renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
    expect(saveDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        defaultPath: expect.stringMatching(/^localhost-form_.*\.png$/),
        filters: [{ name: "PNG Image", extensions: ["png"] }],
      }),
    );
  });

  it("does nothing when the user cancels the save dialog", async () => {
    saveDialog.mockResolvedValue(null);
    const { onError } = renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
    await waitFor(() => expect(saveDialog).toHaveBeenCalled());
    expect(invoke).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("surfaces a write failure via onError", async () => {
    saveDialog.mockResolvedValue("/tmp/shot.png");
    invoke.mockRejectedValue({ code: "io_error", message: "disk full" });
    const { onError } = renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("disk full"));
  });

  it("surfaces a save-dialog failure via onError instead of an unhandled rejection", async () => {
    saveDialog.mockRejectedValue(new Error("dialog plugin unavailable"));
    const { onError } = renderSheet({
      selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
    });
    fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("dialog plugin unavailable"));
    expect(invoke).not.toHaveBeenCalled();
  });

  describe("Copy Image", () => {
    // "aGVsbG8=" is not a real PNG — what is under test is the base64 -> bytes handoff;
    // the PNG decode happens in Rust, behind the mocked plugin boundary.
    const screenshot = { dataUrl: "data:image/png;base64,aGVsbG8=", byteSize: 5 };

    it("is disabled when there is no screenshot", () => {
      renderSheet({ selection: baseSelection({ screenshot: null }) });
      expect(screen.getByRole("button", { name: /copy image/i })).toBeDisabled();
    });

    it("is disabled when the screenshot fails validation", () => {
      renderSheet({
        selection: baseSelection({
          screenshot: { dataUrl: "data:text/html,<script>alert(1)</script>", byteSize: 10 },
        }),
      });
      expect(screen.getByRole("button", { name: /copy image/i })).toBeDisabled();
    });

    it("writes the decoded screenshot bytes to the clipboard", async () => {
      writeImage.mockResolvedValue(undefined);
      const { onError } = renderSheet({ selection: baseSelection({ screenshot }) });
      fireEvent.click(screen.getByRole("button", { name: /copy image/i }));
      await waitFor(() => expect(writeImage).toHaveBeenCalledTimes(1));
      expect(Array.from(writeImage.mock.calls[0][0] as Uint8Array)).toEqual([104, 101, 108, 108, 111]);
      expect(onError).not.toHaveBeenCalled();
    });

    it("does not close the sheet, save to disk, or emit a payload", async () => {
      writeImage.mockResolvedValue(undefined);
      const { onOpenChange, onCopy, onAttach } = renderSheet({ selection: baseSelection({ screenshot }) });
      fireEvent.click(screen.getByRole("button", { name: /copy image/i }));
      await waitFor(() => expect(writeImage).toHaveBeenCalled());
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(onCopy).not.toHaveBeenCalled();
      expect(onAttach).not.toHaveBeenCalled();
      expect(saveDialog).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    });

    it("clears a banner left over from an earlier failure once the copy succeeds", async () => {
      writeImage.mockResolvedValue(undefined);
      const onDismissError = vi.fn();
      renderSheet({ selection: baseSelection({ screenshot }), error: "clipboard unavailable", onDismissError });
      fireEvent.click(screen.getByRole("button", { name: /copy image/i }));
      await waitFor(() => expect(onDismissError).toHaveBeenCalledTimes(1));
    });

    it("surfaces a clipboard failure via onError and leaves the banner alone", async () => {
      writeImage.mockRejectedValue(new Error("clipboard unavailable"));
      const onDismissError = vi.fn();
      const { onError } = renderSheet({ selection: baseSelection({ screenshot }), onDismissError });
      fireEvent.click(screen.getByRole("button", { name: /copy image/i }));
      await waitFor(() => expect(onError).toHaveBeenCalledWith("clipboard unavailable"));
      expect(onDismissError).not.toHaveBeenCalled();
    });
  });

  describe("Annotate", () => {
    const screenshot = { dataUrl: "data:image/png;base64,aGVsbG8=", byteSize: 5 };
    const COMPOSITED = "data:image/png;base64,bWFya2Vk";
    // Decodes to one byte more than the cap while the data URL itself stays well inside
    // MAX_SCREENSHOT_DATA_URL_LENGTH, so only the recomputed byteSize can reject it — a
    // composite that reused the crop's byteSize would sail through.
    const OVER_BUDGET = "data:image/png;base64," + "A".repeat(Math.ceil((GRAB_BUDGET.maxScreenshotBytes + 1) / 3) * 4);

    function annotate() {
      fireEvent.click(screen.getByRole("button", { name: /annotate/i }));
    }

    function surface(): Element {
      const img = screen.getByRole("img", { name: /captured screenshot/i });
      Object.defineProperty(img, "naturalWidth", { value: 800, configurable: true });
      Object.defineProperty(img, "naturalHeight", { value: 400, configurable: true });
      img.getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 800, height: 400, right: 800, bottom: 400, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
      fireEvent.load(img);
      return screen.getByLabelText("Markup drawing surface");
    }

    const PRIMARY = { pointerId: 1, isPrimary: true, button: 0 };

    function drawRect() {
      const svg = surface();
      fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 60, clientY: 60 });
      fireEvent.pointerUp(svg, { ...PRIMARY, clientX: 60, clientY: 60 });
    }

    function marks(): Element[] {
      return [...screen.getByLabelText("Markup drawing surface").querySelectorAll("path")];
    }

    it("is not offered when there is no valid screenshot to draw on", () => {
      renderSheet({ selection: baseSelection({ screenshot: null }) });
      expect(screen.queryByRole("button", { name: /annotate/i })).not.toBeInTheDocument();
    });

    it("is not offered when the screenshot fails validation", () => {
      renderSheet({
        selection: baseSelection({ screenshot: { dataUrl: "data:text/html,<script>alert(1)</script>", byteSize: 10 } }),
      });
      expect(screen.queryByRole("button", { name: /annotate/i })).not.toBeInTheDocument();
    });

    it("swaps the capped preview for an uncapped drawing surface and back again", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      expect(screen.getByRole("img", { name: /captured screenshot/i })).toHaveClass("max-h-48");
      expect(screen.queryByLabelText("Markup drawing surface")).not.toBeInTheDocument();

      annotate();
      surface();
      expect(screen.getByRole("group", { name: /markup tools/i })).toBeInTheDocument();
      // A height cap here would make the img box and the svg box different rectangles, and the
      // overlay maps pointers through the img's — see ScreenshotMarkupCanvas.
      const img = screen.getByRole("img", { name: /captured screenshot/i });
      expect(img.className).not.toMatch(/max-h-/);
      expect(img.parentElement!.className).not.toMatch(/max-h-/);

      annotate();
      expect(screen.queryByLabelText("Markup drawing surface")).not.toBeInTheDocument();
      expect(screen.getByRole("img", { name: /captured screenshot/i })).toHaveClass("max-h-48");
    });

    it("widens the sheet while annotating and narrows it again on toggle off", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      expect(screen.getByRole("dialog")).toHaveClass("sm:max-w-md");

      annotate();
      expect(screen.getByRole("dialog")).toHaveClass("sm:max-w-2xl");
      expect(screen.getByRole("dialog")).not.toHaveClass("sm:max-w-md");

      annotate();
      expect(screen.getByRole("dialog")).toHaveClass("sm:max-w-md");
    });

    it("discards an in-flight stroke when Annotate is toggled off mid-drag", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      const svg = surface();
      fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 60, clientY: 60 });

      annotate();
      annotate();
      surface();

      expect(marks()).toHaveLength(0);
    });

    it("discards a stroke still in flight when a new selection arrives", () => {
      const { rerender } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      const svg = surface();
      fireEvent.pointerDown(svg, { ...PRIMARY, clientX: 10, clientY: 10 });
      fireEvent.pointerMove(svg, { ...PRIMARY, clientX: 60, clientY: 60 });

      // No screenshot on the replacement, so the drawing surface unmounts outright and the
      // pointerup that would have ended the stroke never lands anywhere.
      rerender(
        <GrabConfirmationSheet
          open
          onOpenChange={vi.fn()}
          selection={baseSelection({ screenshot: null, selector: "div.card > button.other" })}
          pageContext={pageContext}
          onCopy={vi.fn()}
          onAttach={vi.fn()}
        />,
      );
      rerender(
        <GrabConfirmationSheet
          open
          onOpenChange={vi.fn()}
          selection={baseSelection({ screenshot, selector: "div.card > button.third" })}
          pageContext={pageContext}
          onCopy={vi.fn()}
          onAttach={vi.fn()}
        />,
      );

      annotate();
      surface();
      expect(marks()).toHaveLength(0);
    });

    it("tells the user annotation is optional while the canvas is open", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      expect(screen.queryByText(/annotation is optional/i)).not.toBeInTheDocument();

      annotate();

      expect(screen.getByText(/annotation is optional.*copy and attach work with or without marks/i)).toBeInTheDocument();
    });

    it("Undo, Copy, and Attach stay real, keyboard-reachable buttons with visible or accessible names while annotating", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();

      const undo = screen.getByRole("button", { name: /undo last mark/i });
      expect(undo.tagName).toBe("BUTTON");
      expect(undo).not.toBeDisabled();
      expect(screen.getByRole("button", { name: /^copy$/i }).tagName).toBe("BUTTON");
      expect(screen.getByRole("button", { name: /attach to ai/i }).tagName).toBe("BUTTON");
    });

    it("counts the marks on the toggle, so the collapsed preview cannot hide what will ship", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();
      annotate();

      expect(screen.queryByLabelText("Markup drawing surface")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Annotate (1)" })).toBeInTheDocument();
    });

    it("reflects the annotated flag in the preview as soon as a mark is drawn, without compositing", () => {
      renderSheet({ selection: baseSelection({ screenshot }) });
      expect(screen.getByText(/\(screenshot attached\)/)).toBeInTheDocument();

      annotate();
      drawRect();

      expect(screen.getByText(/Annotated screenshot attached/i)).toBeInTheDocument();
      expect(compositeAnnotatedPng).not.toHaveBeenCalled();
    });

    it("resets the preview back to the unannotated wording when a new selection arrives", () => {
      const { rerender } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();
      expect(screen.getByText(/Annotated screenshot attached/i)).toBeInTheDocument();

      rerender(
        <GrabConfirmationSheet
          open
          onOpenChange={vi.fn()}
          selection={baseSelection({ screenshot, selector: "div.card > button.other" })}
          pageContext={pageContext}
          onCopy={vi.fn()}
          onAttach={vi.fn()}
        />,
      );

      expect(screen.queryByText(/Annotated screenshot attached/i)).not.toBeInTheDocument();
      expect(screen.getByText(/\(screenshot attached\)/)).toBeInTheDocument();
    });

    it("delivers the composited screenshot through Attach as well as Copy", async () => {
      compositeAnnotatedPng.mockResolvedValue(COMPOSITED);
      const { onAttach } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();

      fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

      await waitFor(() => expect(onAttach).toHaveBeenCalled());
      expect(onAttach.mock.calls[0][0].screenshot).toEqual({ dataUrl: COMPOSITED, byteSize: 6, annotated: true });
    });

    it("clears the marks and collapses the preview when a new selection arrives", () => {
      const { rerender } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();
      expect(marks()).toHaveLength(1);

      rerender(
        <GrabConfirmationSheet
          open
          onOpenChange={vi.fn()}
          selection={baseSelection({ screenshot, selector: "div.card > button.other" })}
          pageContext={pageContext}
          onCopy={vi.fn()}
          onAttach={vi.fn()}
        />,
      );

      expect(screen.queryByLabelText("Markup drawing surface")).not.toBeInTheDocument();
      annotate();
      surface();
      expect(marks()).toHaveLength(0);
    });

    it("leaves the saved bytes untouched when nothing has been drawn", async () => {
      saveDialog.mockResolvedValue("/tmp/shot.png");
      invoke.mockResolvedValue(undefined);
      renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();

      fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));

      await waitFor(() => expect(invoke).toHaveBeenCalled());
      expect(invoke).toHaveBeenCalledWith("write_binary_file", { path: "/tmp/shot.png", base64Data: "aGVsbG8=" });
      expect(compositeAnnotatedPng).not.toHaveBeenCalled();
    });

    it("saves the composited PNG once a mark exists", async () => {
      compositeAnnotatedPng.mockResolvedValue(COMPOSITED);
      saveDialog.mockResolvedValue("/tmp/shot.png");
      invoke.mockResolvedValue(undefined);
      const { onError } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();

      fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));

      await waitFor(() => expect(invoke).toHaveBeenCalled());
      expect(compositeAnnotatedPng).toHaveBeenCalledWith(screenshot.dataUrl, [
        { kind: "rect", x: 10, y: 10, width: 50, height: 50, color: "orange", strokeWidth: 2 },
      ]);
      expect(invoke).toHaveBeenCalledWith("write_binary_file", { path: "/tmp/shot.png", base64Data: "bWFya2Vk" });
      expect(onError).not.toHaveBeenCalled();
    });

    it("copies the composited image to the clipboard once a mark exists", async () => {
      compositeAnnotatedPng.mockResolvedValue(COMPOSITED);
      writeImage.mockResolvedValue(undefined);
      renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();

      fireEvent.click(screen.getByRole("button", { name: /copy image/i }));

      await waitFor(() => expect(writeImage).toHaveBeenCalled());
      expect(Array.from(writeImage.mock.calls[0][0] as Uint8Array)).toEqual([109, 97, 114, 107, 101, 100]);
    });

    it("delivers the composited screenshot, flagged as annotated, in the Copy payload", async () => {
      compositeAnnotatedPng.mockResolvedValue(COMPOSITED);
      const { onCopy } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));

      await waitFor(() => expect(onCopy).toHaveBeenCalled());
      expect(onCopy.mock.calls[0][0].screenshot).toEqual({ dataUrl: COMPOSITED, byteSize: 6, annotated: true });
    });

    it("surfaces a compositing failure via onError instead of an unhandled rejection", async () => {
      compositeAnnotatedPng.mockRejectedValue(new Error("Failed to decode the screenshot for markup compositing"));
      const { onCopy, onError } = renderSheet({ selection: baseSelection({ screenshot }) });
      annotate();
      drawRect();

      fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));

      await waitFor(() => expect(onError).toHaveBeenCalledWith("Failed to decode the screenshot for markup compositing"));
      expect(onCopy).not.toHaveBeenCalled();
    });

    describe("over the screenshot byte budget", () => {
      beforeEach(() => {
        compositeAnnotatedPng.mockResolvedValue(OVER_BUDGET);
      });

      it("saves the raw crop and reports the overflow", async () => {
        saveDialog.mockResolvedValue("/tmp/shot.png");
        invoke.mockResolvedValue(undefined);
        const onDismissError = vi.fn();
        const { onError } = renderSheet({ selection: baseSelection({ screenshot }), onDismissError });
        annotate();
        drawRect();

        fireEvent.click(screen.getByRole("button", { name: /save screenshot/i }));

        await waitFor(() => expect(invoke).toHaveBeenCalled());
        expect(invoke).toHaveBeenCalledWith("write_binary_file", { path: "/tmp/shot.png", base64Data: "aGVsbG8=" });
        expect(onError).toHaveBeenCalledWith(expect.stringMatching(/larger than the 2 MiB limit.*used instead/));
        // The write succeeding must not retract the notice that its marks were dropped.
        expect(onDismissError).not.toHaveBeenCalled();
      });

      it("does not deliver the Copy payload and reports nothing was sent", async () => {
        const onDismissError = vi.fn();
        const { onCopy, onError } = renderSheet({ selection: baseSelection({ screenshot }), onDismissError });
        annotate();
        drawRect();

        fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));

        await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(/larger than the 2 MiB limit.*nothing was sent/)));
        expect(onCopy).not.toHaveBeenCalled();
        // The stale-banner dismissal has to precede it, or the overflow notice never survives.
        expect(onDismissError.mock.invocationCallOrder[0]).toBeLessThan(onError.mock.invocationCallOrder[0]);
      });

      it("does not deliver the Attach payload and reports nothing was sent", async () => {
        const onDismissError = vi.fn();
        const { onAttach, onError } = renderSheet({ selection: baseSelection({ screenshot }), onDismissError });
        annotate();
        drawRect();

        fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));

        await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(/larger than the 2 MiB limit.*nothing was sent/)));
        expect(onAttach).not.toHaveBeenCalled();
        // The stale-banner dismissal has to precede it, or the overflow notice never survives.
        expect(onDismissError.mock.invocationCallOrder[0]).toBeLessThan(onError.mock.invocationCallOrder[0]);
      });

      it("copies the raw crop's bytes and reports the original was used instead", async () => {
        writeImage.mockResolvedValue(undefined);
        const onDismissError = vi.fn();
        const { onError } = renderSheet({ selection: baseSelection({ screenshot }), onDismissError });
        annotate();
        drawRect();

        fireEvent.click(screen.getByRole("button", { name: /copy image/i }));

        await waitFor(() => expect(writeImage).toHaveBeenCalled());
        expect(Array.from(writeImage.mock.calls[0][0] as Uint8Array)).toEqual([104, 101, 108, 108, 111]);
        expect(onError).toHaveBeenCalledWith(expect.stringMatching(/larger than the 2 MiB limit.*used instead/));
        expect(onDismissError).not.toHaveBeenCalled();
      });
    });
  });

  describe("Preview message", () => {
    it("renders the exact markdown formatGrabPayloadAsMarkdown produces for the assembled payload", () => {
      renderSheet();
      expect(screen.getByText("Preview message")).toBeInTheDocument();
      expect(screen.getByText(/\*\*Change\*\* \(suggestion\):/)).toBeInTheDocument();
      expect(screen.getByText(/Element: `div\.card > button`/)).toBeInTheDocument();
    });

    it("omits any screenshot line when the selection carries no screenshot", () => {
      renderSheet({ selection: baseSelection({ screenshot: null }) });
      expect(screen.queryByText(/screenshot attached/i)).not.toBeInTheDocument();
    });

    it("shows the unannotated wording for a valid screenshot with no marks drawn", () => {
      renderSheet({
        selection: baseSelection({ screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 } }),
      });
      expect(screen.getByText(/\(screenshot attached\)/)).toBeInTheDocument();
      expect(screen.queryByText(/annotated screenshot/i)).not.toBeInTheDocument();
    });

    it("updates as intent, priority, and comment change", async () => {
      renderSheet();
      fireEvent.change(screen.getByRole("textbox", { name: /comment/i }), { target: { value: "please fix the spacing" } });
      fireEvent.click(screen.getByRole("combobox", { name: /intent/i }));
      fireEvent.click(screen.getByRole("option", { name: "Fix" }));

      await waitFor(() => expect(screen.getByText(/\*\*Fix\*\* \(suggestion\):/)).toBeInTheDocument());
      // "please fix the spacing" now appears both in the Comment textarea's value and,
      // verbatim, in the Preview message section below it.
      expect(screen.getAllByText(/please fix the spacing/).length).toBeGreaterThan(0);
    });

    it("is not rendered when the assembled payload fails validation", () => {
      renderSheet();
      fireEvent.change(screen.getByRole("textbox", { name: /comment/i }), {
        target: { value: "x".repeat(5000) },
      });
      expect(screen.queryByText("Preview message")).not.toBeInTheDocument();
    });
  });

  it("states in the footer that Attach inserts into the pane rather than sending it", () => {
    renderSheet();
    expect(screen.getByText(/inserts this into the focused pane — it is not sent until you submit it there/i)).toBeInTheDocument();
  });

  describe("Attach target (#328)", () => {
    beforeEach(() => {
      setAttachHoverTarget.mockReset();
    });

    it("labels the button with the resolved target's name", () => {
      renderSheet({ attachTargetPtyId: "pty-1", attachTargetLabel: "#02" });
      expect(screen.getByRole("button", { name: "Attach to #02" })).toBeInTheDocument();
    });

    it("falls back to the generic label when no target is resolved", () => {
      renderSheet({ attachTargetPtyId: null, attachTargetLabel: null });
      expect(screen.getByRole("button", { name: "Attach to AI" })).toBeInTheDocument();
    });

    it("disables Attach and shows an inline reason when there is no target pane", () => {
      renderSheet({ attachTargetPtyId: null, attachTargetLabel: null });
      expect(screen.getByRole("button", { name: /attach to ai/i })).toBeDisabled();
      expect(screen.getByText(/focus a terminal pane first/i)).toBeInTheDocument();
    });

    it("does not show the inline reason when a target pane is resolved", () => {
      renderSheet({ attachTargetPtyId: "pty-1", attachTargetLabel: "#02" });
      expect(screen.queryByText(/focus a terminal pane first/i)).not.toBeInTheDocument();
    });

    it("flashes the target pane on hover and clears it on mouse leave", () => {
      renderSheet({ attachTargetPtyId: "pty-1", attachTargetLabel: "#02" });
      const button = screen.getByRole("button", { name: "Attach to #02" });
      fireEvent.mouseEnter(button);
      expect(setAttachHoverTarget).toHaveBeenCalledWith("pty-1");
      fireEvent.mouseLeave(button);
      expect(setAttachHoverTarget).toHaveBeenLastCalledWith(null);
    });

    it("does not flash a target on hover when there is none to attach to", () => {
      renderSheet({ attachTargetPtyId: null, attachTargetLabel: null });
      fireEvent.mouseEnter(screen.getByRole("button", { name: /attach to ai/i }));
      expect(setAttachHoverTarget).not.toHaveBeenCalled();
    });

    it("clears the hover highlight when the sheet closes", () => {
      const { rerender } = renderSheet({ attachTargetPtyId: "pty-1", attachTargetLabel: "#02" });
      rerender(
        <GrabConfirmationSheet
          open={false}
          onOpenChange={vi.fn()}
          selection={baseSelection()}
          pageContext={pageContext}
          onCopy={vi.fn()}
          onAttach={vi.fn()}
          attachTargetPtyId="pty-1"
          attachTargetLabel="#02"
        />,
      );
      expect(setAttachHoverTarget).toHaveBeenCalledWith(null);
    });

    it("clears the hover highlight on unmount", () => {
      const { unmount } = renderSheet({ attachTargetPtyId: "pty-1", attachTargetLabel: "#02" });
      setAttachHoverTarget.mockClear();
      unmount();
      expect(setAttachHoverTarget).toHaveBeenCalledWith(null);
    });
  });

  describe("error prop (rendered inside the sheet's own portal, above its overlay)", () => {
    it("does not render an error banner when error is unset", () => {
      renderSheet();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("renders the error message when the error prop is set", () => {
      renderSheet({ error: "No active AI pane to attach to — focus a terminal pane first." });
      expect(screen.getByText(/no active ai pane/i)).toBeInTheDocument();
    });

    it("calls onDismissError when the error banner's dismiss button is clicked", () => {
      const onDismissError = vi.fn();
      renderSheet({ error: "something failed", onDismissError });
      fireEvent.click(screen.getByRole("button", { name: /dismiss error/i }));
      expect(onDismissError).toHaveBeenCalledOnce();
    });
  });
});
