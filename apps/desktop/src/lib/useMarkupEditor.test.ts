import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMarkupEditor } from "@/lib/useMarkupEditor";

describe("useMarkupEditor", () => {
  it("starts on the rectangle tool with nothing drawn", () => {
    const { result } = renderHook(() => useMarkupEditor());

    expect(result.current.tool).toBe("rect");
    expect(result.current.shapes).toEqual([]);
    expect(result.current.draft).toBeNull();
  });

  it("switches tool", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("freehand"));

    expect(result.current.tool).toBe("freehand");
  });

  it("commits a rectangle over a begin/extend/end cycle", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 10, y: 20 }));
    expect(result.current.draft).toEqual({ kind: "rect", x: 10, y: 20, width: 0, height: 0 });

    act(() => result.current.extendStroke({ x: 40, y: 60 }));
    expect(result.current.draft).toEqual({ kind: "rect", x: 10, y: 20, width: 30, height: 40 });
    expect(result.current.shapes).toEqual([]);

    act(() => result.current.endStroke());
    expect(result.current.draft).toBeNull();
    expect(result.current.shapes).toEqual([{ kind: "rect", x: 10, y: 20, width: 30, height: 40 }]);
  });

  it("normalises a rectangle dragged up and to the left", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 40, y: 60 }));
    act(() => result.current.extendStroke({ x: 10, y: 20 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 10, y: 20, width: 30, height: 40 }]);
  });

  it("commits an arrow from the press point to the release point", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("arrow"));
    act(() => result.current.beginStroke({ x: 5, y: 5 }));
    act(() => result.current.extendStroke({ x: 50, y: 80 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([{ kind: "arrow", x1: 5, y1: 5, x2: 50, y2: 80 }]);
  });

  it("commits a simplified freehand stroke", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("freehand"));
    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    // The middle point is within MARKUP_FREEHAND_TOLERANCE of the first and is dropped.
    act(() => result.current.extendStroke({ x: 1, y: 0 }));
    act(() => result.current.extendStroke({ x: 30, y: 10 }));
    act(() => result.current.extendStroke({ x: 60, y: 40 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([
      {
        kind: "freehand",
        points: [
          { x: 0, y: 0 },
          { x: 30, y: 10 },
          { x: 60, y: 40 },
        ],
      },
    ]);
  });

  it("commits a stroke whose begin, extend and end all happen before a re-render", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => {
      result.current.beginStroke({ x: 10, y: 20 });
      result.current.extendStroke({ x: 40, y: 60 });
      result.current.endStroke();
    });

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 10, y: 20, width: 30, height: 40 }]);
  });

  it("cancelStroke discards the in-flight shape", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 10, y: 20 }));
    act(() => result.current.extendStroke({ x: 40, y: 60 }));
    act(() => result.current.cancelStroke());

    expect(result.current.draft).toBeNull();
    expect(result.current.shapes).toEqual([]);
  });

  it("ignores extendStroke and endStroke without a stroke in progress", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());

    expect(result.current.draft).toBeNull();
    expect(result.current.shapes).toEqual([]);
  });

  it("discards a zero-area rectangle", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 10, y: 10 }));
    act(() => result.current.extendStroke({ x: 10, y: 90 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([]);
  });

  it("discards a zero-length arrow", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("arrow"));
    act(() => result.current.beginStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([]);
  });

  it("discards a single-point freehand stroke", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("freehand"));
    act(() => result.current.beginStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([]);
  });

  it("discards a freehand stroke whose points never left the press point", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("freehand"));
    act(() => result.current.beginStroke({ x: 10, y: 10 }));
    // simplifyFreehand leaves a two-point array untouched, so nothing upstream drops this.
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([]);
  });

  it("keeps a freehand stroke that moved, even if it returned to the press point", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("freehand"));
    act(() => result.current.beginStroke({ x: 10, y: 10 }));
    act(() => result.current.extendStroke({ x: 40, y: 40 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toHaveLength(1);
  });

  it("undo removes only the last shape", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());
    act(() => result.current.beginStroke({ x: 20, y: 20 }));
    act(() => result.current.extendStroke({ x: 30, y: 30 }));
    act(() => result.current.endStroke());

    act(() => result.current.undo());

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 0, y: 0, width: 10, height: 10 }]);
  });

  it("clear empties the shape list", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());

    act(() => result.current.clear());

    expect(result.current.shapes).toEqual([]);
  });
});
