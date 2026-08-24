import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useMarkupEditor } from "@/lib/useMarkupEditor";

describe("useMarkupEditor", () => {
  it("starts on the rectangle tool with the default colour and width and nothing drawn", () => {
    const { result } = renderHook(() => useMarkupEditor());

    expect(result.current.tool).toBe("rect");
    expect(result.current.color).toBe("orange");
    expect(result.current.strokeWidth).toBe(2);
    expect(result.current.shapes).toEqual([]);
    expect(result.current.draft).toBeNull();
    expect(result.current.editingTextIndex).toBeNull();
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
  });

  it("switches tool", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("freehand"));

    expect(result.current.tool).toBe("freehand");
  });

  it("switches colour and stroke width", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setColor("blue"));
    act(() => result.current.setStrokeWidth(5));

    expect(result.current.color).toBe("blue");
    expect(result.current.strokeWidth).toBe(5);
  });

  it("commits a rectangle over a begin/extend/end cycle, stamped with the current colour and width", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setColor("red"));
    act(() => result.current.setStrokeWidth(5));
    act(() => result.current.beginStroke({ x: 10, y: 20 }));
    expect(result.current.draft).toEqual({ kind: "rect", x: 10, y: 20, width: 0, height: 0, color: "red", strokeWidth: 5 });

    act(() => result.current.extendStroke({ x: 40, y: 60 }));
    expect(result.current.draft).toEqual({ kind: "rect", x: 10, y: 20, width: 30, height: 40, color: "red", strokeWidth: 5 });
    expect(result.current.shapes).toEqual([]);

    act(() => result.current.endStroke());
    expect(result.current.draft).toBeNull();
    expect(result.current.shapes).toEqual([{ kind: "rect", x: 10, y: 20, width: 30, height: 40, color: "red", strokeWidth: 5 }]);
  });

  it("normalises a rectangle dragged up and to the left", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 40, y: 60 }));
    act(() => result.current.extendStroke({ x: 10, y: 20 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 10, y: 20, width: 30, height: 40, color: "orange", strokeWidth: 2 }]);
  });

  it("commits an arrow from the press point to the release point", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.setTool("arrow"));
    act(() => result.current.beginStroke({ x: 5, y: 5 }));
    act(() => result.current.extendStroke({ x: 50, y: 80 }));
    act(() => result.current.endStroke());

    expect(result.current.shapes).toEqual([{ kind: "arrow", x1: 5, y1: 5, x2: 50, y2: 80, color: "orange", strokeWidth: 2 }]);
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
        color: "orange",
        strokeWidth: 2,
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

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 10, y: 20, width: 30, height: 40, color: "orange", strokeWidth: 2 }]);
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

  describe("pin tool", () => {
    it("commits a pin on a plain click, with no drag required", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("pin"));
      act(() => result.current.beginStroke({ x: 15, y: 25 }));
      act(() => result.current.endStroke());

      expect(result.current.shapes).toEqual([{ kind: "pin", x: 15, y: 25, color: "orange" }]);
    });

    it("keeps a pin fixed at the press point even if the pointer moves before release", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("pin"));
      act(() => result.current.beginStroke({ x: 15, y: 25 }));
      act(() => result.current.extendStroke({ x: 100, y: 100 }));
      act(() => result.current.endStroke());

      expect(result.current.shapes).toEqual([{ kind: "pin", x: 15, y: 25, color: "orange" }]);
    });

    it("stamps the pin with the current colour", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("pin"));
      act(() => result.current.setColor("blue"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.endStroke());

      expect(result.current.shapes).toEqual([{ kind: "pin", x: 0, y: 0, color: "blue" }]);
    });
  });

  describe("text tool", () => {
    it("opens a new empty text shape for editing on a click, without going through draft", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 12, y: 34 }));

      expect(result.current.draft).toBeNull();
      expect(result.current.editingTextIndex).toBe(0);
      expect(result.current.shapes).toEqual([{ kind: "text", x: 12, y: 34, text: "", color: "orange" }]);
    });

    it("updates the text of the shape being edited", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("hello"));

      expect(result.current.shapes).toEqual([{ kind: "text", x: 0, y: 0, text: "hello", color: "orange" }]);
    });

    it("truncates text to MARKUP_TEXT_MAX_LENGTH", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("x".repeat(500)));

      expect((result.current.shapes[0] as { text: string }).text).toHaveLength(200);
    });

    it("commits non-blank text and stops editing", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("hello"));
      act(() => result.current.commitText());

      expect(result.current.editingTextIndex).toBeNull();
      expect(result.current.shapes).toEqual([{ kind: "text", x: 0, y: 0, text: "hello", color: "orange" }]);
    });

    it("discards blank text on commit, so an empty label never ships", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.commitText());

      expect(result.current.editingTextIndex).toBeNull();
      expect(result.current.shapes).toEqual([]);
    });

    it("discards whitespace-only text on commit", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("   "));
      act(() => result.current.commitText());

      expect(result.current.shapes).toEqual([]);
    });

    it("does not clear the redo stack on placement — only committing non-blank text is a real action", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.extendStroke({ x: 10, y: 10 }));
      act(() => result.current.endStroke());
      act(() => result.current.undo());
      expect(result.current.canRedo).toBe(true);

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 20, y: 20 }));

      expect(result.current.canRedo).toBe(true);
    });

    it("clears the redo stack once non-blank text is committed", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.extendStroke({ x: 10, y: 10 }));
      act(() => result.current.endStroke());
      act(() => result.current.undo());
      expect(result.current.canRedo).toBe(true);

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 20, y: 20 }));
      act(() => result.current.updateText("hello"));
      act(() => result.current.commitText());

      expect(result.current.canRedo).toBe(false);
    });

    it("keeps the redo stack when a blank text placement is cancelled", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.extendStroke({ x: 10, y: 10 }));
      act(() => result.current.endStroke());
      act(() => result.current.undo());
      expect(result.current.canRedo).toBe(true);

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 20, y: 20 }));
      act(() => result.current.updateText("hello"));
      act(() => result.current.cancelText());

      expect(result.current.canRedo).toBe(true);
    });

    it("cancelText always discards the shape, even with text typed", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("hello"));
      act(() => result.current.cancelText());

      expect(result.current.editingTextIndex).toBeNull();
      expect(result.current.shapes).toEqual([]);
    });

    it("cancelStroke also discards a pending text edit", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("hello"));
      act(() => result.current.cancelStroke());

      expect(result.current.editingTextIndex).toBeNull();
      expect(result.current.shapes).toEqual([]);
    });

    it("updateText and commitText are no-ops without an edit in progress", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.updateText("hello"));
      act(() => result.current.commitText());

      expect(result.current.shapes).toEqual([]);
    });

    it("adds a second text shape after committing the first", () => {
      const { result } = renderHook(() => useMarkupEditor());

      act(() => result.current.setTool("text"));
      act(() => result.current.beginStroke({ x: 0, y: 0 }));
      act(() => result.current.updateText("first"));
      act(() => result.current.commitText());
      act(() => result.current.beginStroke({ x: 10, y: 10 }));
      act(() => result.current.updateText("second"));
      act(() => result.current.commitText());

      expect(result.current.shapes).toEqual([
        { kind: "text", x: 0, y: 0, text: "first", color: "orange" },
        { kind: "text", x: 10, y: 10, text: "second", color: "orange" },
      ]);
    });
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

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 0, y: 0, width: 10, height: 10, color: "orange", strokeWidth: 2 }]);
  });

  it("undo is a no-op with nothing drawn", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.undo());

    expect(result.current.shapes).toEqual([]);
    expect(result.current.canRedo).toBe(false);
  });

  it("redo restores the shape undo removed", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());
    act(() => result.current.undo());
    expect(result.current.shapes).toEqual([]);
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.redo());

    expect(result.current.shapes).toEqual([{ kind: "rect", x: 0, y: 0, width: 10, height: 10, color: "orange", strokeWidth: 2 }]);
    expect(result.current.canRedo).toBe(false);
  });

  it("redo is a no-op with nothing to restore", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.redo());

    expect(result.current.shapes).toEqual([]);
  });

  it("drawing a new shape clears the redo stack", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());
    act(() => result.current.undo());
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.beginStroke({ x: 50, y: 50 }));
    act(() => result.current.extendStroke({ x: 60, y: 60 }));
    act(() => result.current.endStroke());

    expect(result.current.canRedo).toBe(false);
  });

  it("clear empties the shape list and the redo stack", () => {
    const { result } = renderHook(() => useMarkupEditor());

    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());
    act(() => result.current.undo());
    expect(result.current.canRedo).toBe(true);

    act(() => result.current.clear());

    expect(result.current.shapes).toEqual([]);
    expect(result.current.canRedo).toBe(false);
  });

  it("canUndo and canRedo track the shape and redo stacks", () => {
    const { result } = renderHook(() => useMarkupEditor());

    expect(result.current.canUndo).toBe(false);

    act(() => result.current.beginStroke({ x: 0, y: 0 }));
    act(() => result.current.extendStroke({ x: 10, y: 10 }));
    act(() => result.current.endStroke());
    expect(result.current.canUndo).toBe(true);
    expect(result.current.canRedo).toBe(false);

    act(() => result.current.undo());
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);
  });
});
