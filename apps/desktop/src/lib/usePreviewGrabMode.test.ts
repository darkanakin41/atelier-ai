import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { GRAB_BUDGET } from "@atelier/shared";
import { usePreviewGrabMode, type GrabSelection } from "./usePreviewGrabMode";

const { mockInvoke, mockListen } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockListen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

beforeEach(() => {
  vi.clearAllMocks();
  mockInvoke.mockResolvedValue(undefined);
  mockListen.mockResolvedValue(vi.fn());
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

function fullSelectionPayload(overrides: Partial<GrabSelection> = {}): GrabSelection & { id: string } {
  return {
    id: "ws-1",
    type: "select",
    pageTitle: "Example Page",
    selector: "div:nth-of-type(1)",
    domPath: "div:nth-of-type(1)",
    classes: ["foo", "bar"],
    accessibility: { role: "button", accessibleName: "Submit" },
    computedStyles: baseComputedStyles,
    htmlSnippet: "<div>hi</div>",
    textSnippet: "hi",
    nearbyText: ["before", "after"],
    reactComponentName: "MyButton",
    reactSourceFile: "src/Button.tsx:10",
    x: 1,
    y: 2,
    width: 3,
    height: 4,
    screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 },
    ...overrides,
  };
}

function renderWithHandler() {
  const box: { current?: (e: { payload: unknown }) => void } = {};
  mockListen.mockImplementation((_event: string, cb: (e: { payload: unknown }) => void) => {
    box.current = cb;
    return Promise.resolve(vi.fn());
  });
  return (e: { payload: unknown }) => box.current!(e);
}

describe("usePreviewGrabMode", () => {
  it("starts disarmed with no selection", () => {
    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    expect(result.current.armed).toBe(false);
    expect(result.current.lastSelection).toBeNull();
  });

  it("subscribes to preview-grab-selected on mount", () => {
    renderHook(() => usePreviewGrabMode("ws-1"));
    expect(mockListen).toHaveBeenCalledWith("preview-grab-selected", expect.any(Function));
  });

  it("unsubscribes from preview-grab-selected on unmount", async () => {
    const unsubscribe = vi.fn();
    mockListen.mockResolvedValue(unsubscribe);
    const { unmount } = renderHook(() => usePreviewGrabMode("ws-1"));
    // Let subscribeById's listen() promise resolve so the unsubscribe fn is stored.
    await act(async () => {
      await Promise.resolve();
    });
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("toggling arms and invokes preview_grab_set_armed with the new state", () => {
    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));

    act(() => result.current.toggle());
    expect(result.current.armed).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "ws-1", armed: true });

    act(() => result.current.toggle());
    expect(result.current.armed).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "ws-1", armed: false });
  });

  it("disarming sets armed false and invokes preview_grab_set_armed with armed: false", () => {
    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));

    act(() => result.current.toggle());
    expect(result.current.armed).toBe(true);

    act(() => result.current.disarm());
    expect(result.current.armed).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "ws-1", armed: false });
  });

  it("disarming while already disarmed is a no-op on state but still invokes the command", () => {
    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));

    act(() => result.current.disarm());
    expect(result.current.armed).toBe(false);
    expect(mockInvoke).toHaveBeenCalledWith("preview_grab_set_armed", { paneId: "ws-1", armed: false });
  });

  it("updates lastSelection with the full captured payload when a matching event fires", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({ payload: fullSelectionPayload() });
    });

    expect(result.current.lastSelection).toEqual({
      type: "select",
      pageTitle: "Example Page",
      selector: "div:nth-of-type(1)",
      domPath: "div:nth-of-type(1)",
      classes: ["foo", "bar"],
      accessibility: { role: "button", accessibleName: "Submit" },
      computedStyles: baseComputedStyles,
      htmlSnippet: "<div>hi</div>",
      textSnippet: "hi",
      nearbyText: ["before", "after"],
      reactComponentName: "MyButton",
      reactSourceFile: "src/Button.tsx:10",
      x: 1,
      y: 2,
      width: 3,
      height: 4,
      screenshot: { dataUrl: "data:image/png;base64,abc123", byteSize: 42 },
    });
  });

  it("passes screenshot through sanitizeSelection unchanged", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({ payload: fullSelectionPayload({ screenshot: null }) });
    });
    expect(result.current.lastSelection?.screenshot).toBeNull();

    const screenshot = { dataUrl: "data:image/png;base64,xyz789", byteSize: 99 };
    act(() => {
      handler({ payload: fullSelectionPayload({ screenshot }) });
    });
    expect(result.current.lastSelection?.screenshot).toEqual(screenshot);
  });

  it("ignores events for a different workspace id", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({ payload: { ...fullSelectionPayload(), id: "ws-2" } });
    });

    expect(result.current.lastSelection).toBeNull();
  });

  it("redacts secret-shaped substrings in htmlSnippet, textSnippet, and nearbyText", async () => {
    const handler = renderWithHandler();
    const secret = "AKIAABCDEFGHIJKLMNOP";

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: fullSelectionPayload({
          htmlSnippet: `<div data-key="${secret}">hi</div>`,
          textSnippet: `token is ${secret}`,
          nearbyText: [`near ${secret}`, "clean text"],
        }),
      });
    });

    expect(result.current.lastSelection?.htmlSnippet).not.toContain(secret);
    expect(result.current.lastSelection?.textSnippet).not.toContain(secret);
    expect(result.current.lastSelection?.nearbyText[0]).not.toContain(secret);
    expect(result.current.lastSelection?.nearbyText[1]).toBe("clean text");
    expect(result.current.lastSelection?.htmlSnippet).toContain("[redacted]");
  });

  it("trims a whitespace-only pageTitle down to empty", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({ payload: fullSelectionPayload({ pageTitle: "   " }) });
    });

    expect(result.current.lastSelection?.pageTitle).toBe("");
  });

  it("redacts secret-shaped substrings in pageTitle", async () => {
    const handler = renderWithHandler();
    const secret = "AKIAABCDEFGHIJKLMNOP";

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({ payload: fullSelectionPayload({ pageTitle: `Dashboard ${secret}` }) });
    });

    expect(result.current.lastSelection?.pageTitle).not.toContain(secret);
    expect(result.current.lastSelection?.pageTitle).toContain("[redacted]");
  });

  it("caps captured string/array fields to GRAB_BUDGET limits", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: fullSelectionPayload({
          pageTitle: "t ".repeat(GRAB_BUDGET.maxTitleLength + 50),
          selector: "a".repeat(GRAB_BUDGET.maxSelectorLength + 100),
          domPath: "b".repeat(GRAB_BUDGET.maxDomPathLength + 100),
          classes: Array.from({ length: GRAB_BUDGET.maxClassesCount + 10 }, (_, i) => `class-${i}-${"x".repeat(200)}`),
          accessibility: {
            role: "r ".repeat(GRAB_BUDGET.maxRoleLength + 50),
            accessibleName: "n ".repeat(GRAB_BUDGET.maxAccessibleNameLength + 50),
          },
          computedStyles: Object.fromEntries(
            Object.keys(baseComputedStyles).map((key) => [key, "s ".repeat(GRAB_BUDGET.maxComputedStyleValueLength + 50)]),
          ) as GrabSelection["computedStyles"],
          htmlSnippet: "c ".repeat(GRAB_BUDGET.maxHtmlSnippetLength + 500),
          textSnippet: "d ".repeat(GRAB_BUDGET.maxTextSnippetLength + 500),
          nearbyText: Array.from({ length: GRAB_BUDGET.maxNearbyTextEntries + 5 }, (_, i) => `e${i} `.repeat(200)),
          reactComponentName: "f".repeat(GRAB_BUDGET.maxReactComponentNameLength + 50),
          reactSourceFile: "g".repeat(GRAB_BUDGET.maxReactSourceFileLength + 50),
        }),
      });
    });

    const sel = result.current.lastSelection!;
    expect(sel.pageTitle.length).toBe(GRAB_BUDGET.maxTitleLength);
    expect(sel.selector.length).toBe(GRAB_BUDGET.maxSelectorLength);
    expect(sel.domPath.length).toBe(GRAB_BUDGET.maxDomPathLength);
    expect(sel.classes.length).toBe(GRAB_BUDGET.maxClassesCount);
    expect(sel.classes.every((c) => c.length <= GRAB_BUDGET.maxClassNameLength)).toBe(true);
    expect(sel.accessibility.role?.length).toBe(GRAB_BUDGET.maxRoleLength);
    expect(sel.accessibility.accessibleName?.length).toBe(GRAB_BUDGET.maxAccessibleNameLength);
    expect(Object.values(sel.computedStyles).every((v) => v.length <= GRAB_BUDGET.maxComputedStyleValueLength)).toBe(true);
    expect(sel.htmlSnippet.length).toBe(GRAB_BUDGET.maxHtmlSnippetLength);
    expect(sel.textSnippet.length).toBe(GRAB_BUDGET.maxTextSnippetLength);
    expect(sel.nearbyText.length).toBe(GRAB_BUDGET.maxNearbyTextEntries);
    expect(sel.nearbyText.every((t) => t.length <= GRAB_BUDGET.maxNearbyTextEntryLength)).toBe(true);
    expect(sel.reactComponentName?.length).toBe(GRAB_BUDGET.maxReactComponentNameLength);
    expect(sel.reactSourceFile?.length).toBe(GRAB_BUDGET.maxReactSourceFileLength);
  });

  it("redacts secret-shaped substrings in accessibility.accessibleName", async () => {
    const handler = renderWithHandler();
    const secret = "AKIAABCDEFGHIJKLMNOP";

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: fullSelectionPayload({
          accessibility: { role: "button", accessibleName: `Copy ${secret}` },
        }),
      });
    });

    expect(result.current.lastSelection?.accessibility.accessibleName).not.toContain(secret);
    expect(result.current.lastSelection?.accessibility.accessibleName).toContain("[redacted]");
  });

  it("preserves null accessibility.role/accessibleName", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: fullSelectionPayload({ accessibility: { role: null, accessibleName: null } }),
      });
    });

    expect(result.current.lastSelection?.accessibility).toEqual({ role: null, accessibleName: null });
  });

  it("preserves null reactComponentName/reactSourceFile", async () => {
    const handler = renderWithHandler();

    const { result } = renderHook(() => usePreviewGrabMode("ws-1"));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handler({
        payload: fullSelectionPayload({ reactComponentName: null, reactSourceFile: null }),
      });
    });

    expect(result.current.lastSelection?.reactComponentName).toBeNull();
    expect(result.current.lastSelection?.reactSourceFile).toBeNull();
  });
});
