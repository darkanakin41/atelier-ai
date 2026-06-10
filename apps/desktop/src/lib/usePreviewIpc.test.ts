import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { usePreviewIpc } from "./usePreviewIpc";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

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

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("usePreviewIpc", () => {
  it("does not call preview_open when url is null", () => {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;
    renderHook(() => usePreviewIpc("ws-1", null, panelRef, vi.fn()));
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_open", expect.anything());
  });

  it("calls preview_open with the workspace id and url when mounted", async () => {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;
    renderHook(() => usePreviewIpc("ws-1", "http://localhost:5173", panelRef, vi.fn()));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ id: "ws-1", url: "http://localhost:5173" }),
      ),
    );
  });

  it("calls preview_close with matching gen when unmounted while preview_open is in-flight", async () => {
    let resolveOpen!: () => void;
    mockInvoke.mockReturnValueOnce(new Promise<void>((resolve) => { resolveOpen = resolve; }));

    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;

    const { unmount } = renderHook(() =>
      usePreviewIpc("ws-1", "http://localhost:5173", panelRef, vi.fn()),
    );

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    const openGen = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")![1].gen;

    unmount();
    resolveOpen();

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_close",
        expect.objectContaining({ id: "ws-1", gen: openGen }),
      ),
    );
  });

  it("does not issue a follow-up sendBounds after a resize resolves when the effect was cancelled during the resize", async () => {
    let resolveResize!: () => void;
    mockInvoke
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(new Promise<void>((resolve) => { resolveResize = resolve; }));

    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;

    const { unmount } = renderHook(() =>
      usePreviewIpc("ws-1", "http://localhost:5173", panelRef, vi.fn()),
    );

    // Wait for the initial preview_open to settle
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );

    // Trigger a resize — it starts but doesn't resolve yet
    window.dispatchEvent(new Event("resize"));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything()),
    );

    // Unmount while resize is in-flight, then resolve it
    unmount();
    resolveResize();

    // Give microtasks time to flush
    await waitFor(() => {
      const resizeCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_resize");
      expect(resizeCalls).toHaveLength(1);
    });
  });

  it("clears the error via onError(null) when url changes after a failed open", async () => {
    mockInvoke.mockRejectedValueOnce("WebView2 init failed");
    const onError = vi.fn();
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;

    const { rerender } = renderHook(
      ({ url }: { url: string }) => usePreviewIpc("ws-1", url, panelRef, onError),
      { initialProps: { url: "http://localhost:5173" } },
    );

    // Wait for the open to fail and onError to be called with an error string
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(expect.stringContaining("WebView2 init failed")),
    );

    vi.clearAllMocks();

    // Change the URL — the new effect should call onError(null) before the next open attempt
    rerender({ url: "http://localhost:3000" });

    await waitFor(() => expect(onError).toHaveBeenCalledWith(null));
  });
});
