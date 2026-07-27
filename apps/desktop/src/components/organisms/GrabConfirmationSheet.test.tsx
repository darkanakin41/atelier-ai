import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GrabConfirmationSheet } from "./GrabConfirmationSheet";
import type { GrabSelection } from "@/lib/usePreviewGrabMode";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const saveDialog = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: saveDialog }));

const writeImage = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeImage }));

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
  });

  it("renders the page url/title, selector, dimensions, and HTML snippet as escaped text", () => {
    renderSheet();
    expect(screen.getByText("Checkout")).toBeInTheDocument();
    expect(screen.getByText("http://localhost:5173/form")).toBeInTheDocument();
    expect(screen.getByText("div.card > button")).toBeInTheDocument();
    expect(screen.getByText(/120×40/)).toBeInTheDocument();
    expect(screen.getByText('<button class="card primary">Submit</button>')).toBeInTheDocument();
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

  it("calls onCopy with the assembled payload when Copy is clicked", () => {
    const { onCopy } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    const payload = onCopy.mock.calls[0][0];
    expect(payload.target.selector).toBe("div.card > button");
    expect(payload.intent).toBe("change");
    expect(payload.priority).toBe("suggestion");
    expect(payload.pageContext).toEqual(pageContext);
  });

  it("calls onAttach with the assembled payload when Attach to AI is clicked", () => {
    const { onAttach } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /attach to ai/i }));
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(onAttach.mock.calls[0][0].target.selector).toBe("div.card > button");
  });

  it("includes the typed comment in the assembled payload", () => {
    const { onCopy } = renderSheet();
    fireEvent.change(screen.getByRole("textbox", { name: /comment/i }), { target: { value: "please fix the spacing" } });
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
    expect(onCopy.mock.calls[0][0].userComment).toBe("please fix the spacing");
  });

  it("calls onOpenChange(false) when Cancel is clicked", () => {
    const { onOpenChange } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not call onCopy/onAttach when Cancel is clicked", () => {
    const { onCopy, onAttach } = renderSheet();
    fireEvent.click(screen.getByRole("button", { name: /cancel/i }));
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

  it("includes a selected intent and priority in the assembled payload", () => {
    const { onCopy } = renderSheet();
    fireEvent.click(screen.getByRole("combobox", { name: /intent/i }));
    fireEvent.click(screen.getByRole("option", { name: "Fix" }));
    fireEvent.click(screen.getByRole("combobox", { name: /priority/i }));
    fireEvent.click(screen.getByRole("option", { name: "Blocking" }));
    fireEvent.click(screen.getByRole("button", { name: /^copy$/i }));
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
