import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { usePreviewIpc } from "./usePreviewIpc";

type PreviewNavigatedPayload = { paneId: string; url: string; canGoBack: boolean; canGoForward: boolean };
type PreviewClosedPayload = { paneId: string };
type PreviewCrashedPayload = { paneId: string };

const { mockInvoke, mockListen } = vi.hoisted(() => ({
  mockInvoke: vi.fn().mockResolvedValue(undefined),
  mockListen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

beforeEach(() => {
  vi.clearAllMocks();
  mockListen.mockImplementation(() => Promise.resolve(() => {}));
});
afterEach(() => {
  vi.restoreAllMocks();
});

function handlerFor(event: string) {
  const call = mockListen.mock.calls.find(([e]) => e === event);
  return call?.[1] as (e: {
    payload: PreviewNavigatedPayload | PreviewClosedPayload | PreviewCrashedPayload;
  }) => void;
}

describe("usePreviewIpc", () => {
  it("starts idle and calls preview_open with the pane id and url on open()", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    expect(result.current.status).toBe("idle");

    await act(async () => {
      result.current.open("http://localhost:5173");
    });

    expect(mockInvoke).toHaveBeenCalledWith("preview_open", {
      paneId: "ws-1",
      url: "http://localhost:5173",
      browserPath: undefined,
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));
  });

  it("sets status to crashed-disconnected and calls onError when preview_open rejects", async () => {
    mockInvoke.mockRejectedValueOnce("no browser found");
    const onError = vi.fn();
    const { result } = renderHook(() => usePreviewIpc("ws-1", onError));

    await act(async () => {
      result.current.open("http://localhost:5173");
    });

    await waitFor(() => expect(result.current.status).toBe("crashed-disconnected"));
    expect(onError).toHaveBeenCalledWith("no browser found");
  });

  it("updates canGoBack/canGoForward/currentUrl on a matching preview-navigated event", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() =>
      handlerFor("preview-navigated")({
        payload: { paneId: "ws-1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: false },
      }),
    );

    expect(result.current.canGoBack).toBe(true);
    expect(result.current.canGoForward).toBe(false);
    expect(result.current.currentUrl).toBe("http://localhost:5173/page2");
  });

  it("ignores a preview-navigated event for a different pane id", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() =>
      handlerFor("preview-navigated")({
        payload: { paneId: "ws-2", url: "http://other/page", canGoBack: true, canGoForward: true },
      }),
    );

    expect(result.current.canGoBack).toBe(false);
    expect(result.current.canGoForward).toBe(false);
    expect(result.current.currentUrl).toBe("http://localhost:5173");
  });

  it("resets to idle when a preview-closed event fires for this pane id", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() => handlerFor("preview-closed")({ payload: { paneId: "ws-1" } }));

    expect(result.current.status).toBe("idle");
  });

  it("ignores a preview-closed event for a different pane id", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() => handlerFor("preview-closed")({ payload: { paneId: "ws-2" } }));

    expect(result.current.status).toBe("connected");
  });

  it("opens instead of navigating when navigate() is called before open() has resolved", () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    result.current.navigate("http://localhost:3000");
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", expect.objectContaining({ url: "http://localhost:3000" }));
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
  });

  it("does not fire a second preview_open when navigate() is called while a launch is still in flight", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((res) => { resolveOpen = () => res(undefined); }),
    );
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));

    act(() => {
      result.current.open("http://localhost:5173");
    });
    expect(result.current.status).toBe("launching");

    // Effect re-fires (resolvedUrl changed) before the first launch resolved.
    act(() => {
      result.current.navigate("http://localhost:5173/page2");
    });

    const openCalls = mockInvoke.mock.calls.filter(([cmd]) => cmd === "preview_open");
    expect(openCalls).toHaveLength(1);
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());

    await act(async () => {
      resolveOpen();
    });
  });

  it("applies the latest navigate() URL requested during an in-flight launch once that launch resolves", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((res) => { resolveOpen = () => res(undefined); }),
    );
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));

    act(() => {
      result.current.open("http://localhost:5173");
    });
    expect(result.current.status).toBe("launching");

    // Effect re-fires (resolvedUrl changed) before the first launch resolved;
    // this should be queued, not dropped.
    act(() => {
      result.current.navigate("http://localhost:5173/page2");
    });

    await act(async () => {
      resolveOpen();
    });

    await waitFor(() => expect(result.current.status).toBe("connected"));
    expect(mockInvoke).toHaveBeenCalledWith("preview_navigate", { paneId: "ws-1", url: "http://localhost:5173/page2" });
    expect(result.current.currentUrl).toBe("http://localhost:5173/page2");
  });

  it("does not re-navigate when the queued pending URL matches the URL that just resolved", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((res) => { resolveOpen = () => res(undefined); }),
    );
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));

    act(() => {
      result.current.open("http://localhost:5173");
    });
    act(() => {
      result.current.navigate("http://localhost:5173");
    });

    await act(async () => {
      resolveOpen();
    });

    await waitFor(() => expect(result.current.status).toBe("connected"));
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_navigate", expect.anything());
  });

  it("threads browserPath through to preview_open on navigate()'s fallback-to-open path", () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    result.current.navigate("http://localhost:3000", "C:/custom/msedge.exe");
    expect(mockInvoke).toHaveBeenCalledWith("preview_open", {
      paneId: "ws-1",
      url: "http://localhost:3000",
      browserPath: "C:/custom/msedge.exe",
    });
  });

  it("calls preview_navigate when navigate() is called after open() has resolved", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() => result.current.navigate("http://localhost:5173/page2"));

    expect(mockInvoke).toHaveBeenCalledWith("preview_navigate", { paneId: "ws-1", url: "http://localhost:5173/page2" });
  });

  it("calls preview_back/preview_forward/preview_reload only after open() has resolved", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));

    act(() => {
      result.current.goBack();
      result.current.goForward();
      result.current.reload();
    });
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_back", expect.anything());
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_forward", expect.anything());
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_reload", expect.anything());

    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() => {
      result.current.goBack();
      result.current.goForward();
      result.current.reload();
    });
    expect(mockInvoke).toHaveBeenCalledWith("preview_back", { paneId: "ws-1" });
    expect(mockInvoke).toHaveBeenCalledWith("preview_forward", { paneId: "ws-1" });
    expect(mockInvoke).toHaveBeenCalledWith("preview_reload", { paneId: "ws-1" });
  });

  it("sets status to crashed-disconnected when a preview-crashed event fires for this pane id", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() =>
      handlerFor("preview-navigated")({
        payload: { paneId: "ws-1", url: "http://localhost:5173/page2", canGoBack: true, canGoForward: true },
      }),
    );
    expect(result.current.canGoBack).toBe(true);

    act(() => handlerFor("preview-crashed")({ payload: { paneId: "ws-1" } }));

    expect(result.current.status).toBe("crashed-disconnected");
    expect(result.current.canGoBack).toBe(false);
    expect(result.current.canGoForward).toBe(false);
  });

  it("ignores a preview-crashed event for a different pane id", async () => {
    const { result } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));

    act(() => handlerFor("preview-crashed")({ payload: { paneId: "ws-2" } }));

    expect(result.current.status).toBe("connected");
  });

  it("closes the orphaned browser when the component unmounts before preview_open resolves", async () => {
    let resolveOpen: () => void = () => {};
    mockInvoke.mockImplementationOnce(
      () => new Promise<void>((res) => { resolveOpen = () => res(undefined); }),
    );
    const { result, unmount } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));

    act(() => {
      result.current.open("http://localhost:5173");
    });
    expect(result.current.status).toBe("launching");

    // Unmount while the launch is still in flight; openedRef never flipped true,
    // so the unmount effect itself skips the close. The late resolution must close it.
    unmount();
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_close", expect.anything());

    await act(async () => {
      resolveOpen();
    });

    expect(mockInvoke).toHaveBeenCalledWith("preview_close", { paneId: "ws-1" });
  });

  it("calls preview_close on unmount only if the preview was actually opened", async () => {
    const { unmount } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    unmount();
    expect(mockInvoke).not.toHaveBeenCalledWith("preview_close", expect.anything());
  });

  it("calls preview_close on unmount after a successful open", async () => {
    const { result, unmount } = renderHook(() => usePreviewIpc("ws-1", vi.fn()));
    await act(async () => {
      result.current.open("http://localhost:5173");
    });
    await waitFor(() => expect(result.current.status).toBe("connected"));
    unmount();
    expect(mockInvoke).toHaveBeenCalledWith("preview_close", { paneId: "ws-1" });
  });
});
