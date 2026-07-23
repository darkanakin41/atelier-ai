import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRef } from "react";
import { usePreviewIpc, computeBounds } from "./usePreviewIpc";

type PreviewNavigatedPayload = { id: string; url: string; canGoBack: boolean; canGoForward: boolean; gen: number };

const { mockInvoke, mockSubscribeById } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockSubscribeById: vi.fn((_event: string, _id: string, _onMatch: (p: PreviewNavigatedPayload) => void) => () => {}),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("./tauriEventSubscription", () => ({ subscribeById: mockSubscribeById }));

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

describe("computeBounds", () => {
  it("returns the workspace id and rect dimensions when the rect is non-zero", () => {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    expect(computeBounds(div, "ws-1")).toEqual({ id: "ws-1", x: 100, y: 200, w: 300, h: 400 });
  });

  it("returns null when the rect has zero width or height", () => {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue({ ...NON_ZERO_RECT, width: 0 });
    expect(computeBounds(div, "ws-1")).toBeNull();
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue({ ...NON_ZERO_RECT, height: 0 });
    expect(computeBounds(div, "ws-1")).toBeNull();
  });
});

describe("usePreviewIpc", () => {
  it("does not call preview_open when url is null", () => {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;
    renderHook(() => usePreviewIpc("ws-1", null, true, panelRef, vi.fn()));
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_open", expect.anything());
  });

  it("calls preview_open with the workspace id, url, and visible when mounted", async () => {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;
    renderHook(() => usePreviewIpc("ws-1", "http://localhost:5173", true, panelRef, vi.fn()));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ id: "ws-1", url: "http://localhost:5173", visible: true }),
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
      usePreviewIpc("ws-1", "http://localhost:5173", true, panelRef, vi.fn()),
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
      usePreviewIpc("ws-1", "http://localhost:5173", true, panelRef, vi.fn()),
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

  it("scopes calls by paneId — two hooks with different paneIds open and close independently", async () => {
    const divA = document.createElement("div");
    const divB = document.createElement("div");
    vi.spyOn(divA, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    vi.spyOn(divB, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRefA = { current: divA } as any;
    const panelRefB = { current: divB } as any;

    const { unmount: unmountA } = renderHook(() =>
      usePreviewIpc("pane-a", "http://localhost:5173", true, panelRefA, vi.fn()),
    );
    renderHook(() => usePreviewIpc("pane-b", "http://localhost:5173", true, panelRefB, vi.fn()));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ id: "pane-a" }),
      ),
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ id: "pane-b" }),
      ),
    );

    unmountA();
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_close",
        expect.objectContaining({ id: "pane-a" }),
      ),
    );
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "preview_close",
      expect.objectContaining({ id: "pane-b" }),
    );
  });

  it("clears the error via onError(null) when url changes after a failed open", async () => {
    mockInvoke.mockRejectedValueOnce("WebView2 init failed");
    const onError = vi.fn();
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    const panelRef = { current: div } as any;

    const { rerender } = renderHook(
      ({ url }: { url: string }) => usePreviewIpc("ws-1", url, true, panelRef, onError),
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

describe("usePreviewIpc navigation state", () => {
  function makePanel() {
    const div = document.createElement("div");
    vi.spyOn(div, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
    return { current: div } as any;
  }
  function navCallback() {
    const call = mockSubscribeById.mock.calls.find(([event]) => event === "preview-navigated");
    return call![2] as (p: PreviewNavigatedPayload) => void;
  }
  function openGen() {
    return mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")![1].gen as number;
  }

  it("subscribes to preview-navigated scoped to the workspace id", () => {
    renderHook(() => usePreviewIpc("ws-1", "http://localhost:5173", true, makePanel(), vi.fn()));
    expect(mockSubscribeById).toHaveBeenCalledWith("preview-navigated", "ws-1", expect.any(Function));
  });

  it("updates canGoBack/canGoForward/currentUrl when a matching preview-navigated event fires", async () => {
    const { result } = renderHook(() =>
      usePreviewIpc("ws-1", "http://localhost:5173", true, makePanel(), vi.fn()),
    );
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()));

    act(() =>
      navCallback()({
        id: "ws-1",
        url: "http://localhost:5173/page2",
        canGoBack: true,
        canGoForward: false,
        gen: openGen(),
      }),
    );

    expect(result.current.canGoBack).toBe(true);
    expect(result.current.canGoForward).toBe(false);
    expect(result.current.currentUrl).toBe("http://localhost:5173/page2");
  });

  it("ignores a preview-navigated event whose gen does not match the current session", async () => {
    const { result } = renderHook(() =>
      usePreviewIpc("ws-1", "http://localhost:5173", true, makePanel(), vi.fn()),
    );
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()));

    act(() =>
      navCallback()({
        id: "ws-1",
        url: "http://stale/page",
        canGoBack: true,
        canGoForward: true,
        gen: openGen() + 999,
      }),
    );

    expect(result.current.canGoBack).toBe(false);
    expect(result.current.canGoForward).toBe(false);
    expect(result.current.currentUrl).toBeNull();
  });

  it("resets nav state to its initial values when the url prop changes", async () => {
    const panelRef = makePanel();
    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => usePreviewIpc("ws-1", url, true, panelRef, vi.fn()),
      { initialProps: { url: "http://localhost:5173" } },
    );
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()));

    act(() =>
      navCallback()({
        id: "ws-1",
        url: "http://localhost:5173/page2",
        canGoBack: true,
        canGoForward: true,
        gen: openGen(),
      }),
    );
    expect(result.current.canGoBack).toBe(true);
    expect(result.current.currentUrl).toBe("http://localhost:5173/page2");

    rerender({ url: "http://localhost:3000" });

    expect(result.current.canGoBack).toBe(false);
    expect(result.current.canGoForward).toBe(false);
    expect(result.current.currentUrl).toBeNull();
  });

  it("does not invoke preview_navigate on goBack/goForward before preview_open resolves", async () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {})); // preview_open never resolves
    const { result } = renderHook(() =>
      usePreviewIpc("ws-1", "http://localhost:5173", true, makePanel(), vi.fn()),
    );
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()));

    act(() => {
      result.current.goBack();
      result.current.goForward();
    });

    expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
  });
});

function renderPreviewIpc(url: string | null, visible: boolean) {
  return renderHook(
    ({ url, visible }: { url: string | null; visible: boolean }) => {
      const ref = useRef<HTMLDivElement>(document.createElement("div"));
      usePreviewIpc("ws-1", url, visible, ref, vi.fn());
    },
    { initialProps: { url, visible } },
  );
}

describe("usePreviewIpc visibility", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(NON_ZERO_RECT);
  });

  it("calls preview_set_visible(false) when visible flips to false after opening", async () => {
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    rerender({ url: "http://localhost:5173", visible: false });
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ id: "ws-1", visible: false }),
      ),
    );
  });

  it("calls preview_set_visible(true) and re-sends bounds when visible flips back to true", async () => {
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    rerender({ url: "http://localhost:5173", visible: false });
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ visible: false }),
      ),
    );
    mockInvoke.mockClear();
    rerender({ url: "http://localhost:5173", visible: true });
    await vi.waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ visible: true }),
      );
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
  });

  it("does not call preview_set_visible before the webview has finished opening", () => {
    mockInvoke.mockReturnValueOnce(new Promise(() => {})); // preview_open never resolves
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    rerender({ url: "http://localhost:5173", visible: false });
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_set_visible", expect.anything());
  });

  it("hides immediately after open resolves if visible flipped false while opening was in-flight", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveOpen = resolve; }),
    );
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    rerender({ url: "http://localhost:5173", visible: false });
    resolveOpen();
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ visible: false }),
      ),
    );
  });

  it("still opens the webview when mounted with visible=false, passing visible:false so Rust hides it before returning", async () => {
    renderPreviewIpc("http://localhost:5173", false);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ id: "ws-1", url: "http://localhost:5173", visible: false }),
      ),
    );
    // Rust already hid it synchronously during preview_open — no redundant follow-up call.
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_set_visible", expect.anything());
  });

  it("shows the webview once opening resolves if visible flipped true while preview_open was still in-flight", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveOpen = resolve; }),
    );
    const { rerender } = renderPreviewIpc("http://localhost:5173", false);
    rerender({ url: "http://localhost:5173", visible: true });
    resolveOpen();
    await vi.waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ id: "ws-1", visible: true }),
      );
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
  });

  it("shows and resizes a pane that was created hidden once visibility flips to true", async () => {
    const { rerender } = renderPreviewIpc("http://localhost:5173", false);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    mockInvoke.mockClear();
    rerender({ url: "http://localhost:5173", visible: true });
    await vi.waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ id: "ws-1", visible: true }),
      );
      expect(mockInvoke).toHaveBeenCalledWith("preview_resize", expect.anything());
    });
  });

  it("uses the new generation for a visibility toggle after url changes mid-flight", async () => {
    const { rerender } = renderPreviewIpc("http://localhost:5173", true);
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.anything()),
    );
    const firstGen = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")![1].gen;

    // Changing the url tears down the old effect (new gen assigned, openedRef reset)
    // and opens a fresh webview under a new generation.
    mockInvoke.mockClear();
    rerender({ url: "http://localhost:3000", visible: true });
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_open",
        expect.objectContaining({ url: "http://localhost:3000" }),
      ),
    );
    const secondGen = mockInvoke.mock.calls.find(([cmd]) => cmd === "preview_open")![1].gen;
    expect(secondGen).not.toBe(firstGen);

    // A visibility flip now must carry the new generation, not the torn-down one.
    mockInvoke.mockClear();
    rerender({ url: "http://localhost:3000", visible: false });
    await vi.waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith(
        "preview_set_visible",
        expect.objectContaining({ id: "ws-1", visible: false, gen: secondGen }),
      ),
    );
  });
});
