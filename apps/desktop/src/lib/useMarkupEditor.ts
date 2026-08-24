import { useRef, useState } from "react";
import {
  DEFAULT_MARKUP_COLOR,
  DEFAULT_MARKUP_STROKE_WIDTH,
  MARKUP_TEXT_MAX_LENGTH,
  simplifyFreehand,
  type MarkupColor,
  type MarkupPoint,
  type MarkupShape,
  type MarkupStrokeWidth,
} from "@/lib/markupShapes";

export type MarkupTool = MarkupShape["kind"];

export type MarkupEditor = {
  tool: MarkupTool;
  color: MarkupColor;
  strokeWidth: MarkupStrokeWidth;
  shapes: MarkupShape[];
  draft: MarkupShape | null;
  editingTextIndex: number | null;
  canUndo: boolean;
  canRedo: boolean;
  setTool: (tool: MarkupTool) => void;
  setColor: (color: MarkupColor) => void;
  setStrokeWidth: (width: MarkupStrokeWidth) => void;
  beginStroke: (point: MarkupPoint) => void;
  extendStroke: (point: MarkupPoint) => void;
  endStroke: () => void;
  cancelStroke: () => void;
  updateText: (text: string) => void;
  commitText: () => void;
  cancelText: () => void;
  undo: () => void;
  redo: () => void;
  clear: () => void;
};

// The text tool never produces a draft — see beginStroke — so startShape only has to cover the
// tools that do.
type DraftableTool = Exclude<MarkupTool, "text">;

function startShape(tool: DraftableTool, point: MarkupPoint, color: MarkupColor, strokeWidth: MarkupStrokeWidth): MarkupShape {
  switch (tool) {
    case "rect":
      return { kind: "rect", x: point.x, y: point.y, width: 0, height: 0, color, strokeWidth };
    case "arrow":
      return { kind: "arrow", x1: point.x, y1: point.y, x2: point.x, y2: point.y, color, strokeWidth };
    case "freehand":
      return { kind: "freehand", points: [point], color, strokeWidth };
    case "pin":
      return { kind: "pin", x: point.x, y: point.y, color };
  }
}

function extendShape(shape: MarkupShape, point: MarkupPoint, origin: MarkupPoint): MarkupShape {
  switch (shape.kind) {
    // Normalised against the press point so dragging up or left still yields a positive-extent
    // rect rather than one the renderers would draw inside out.
    case "rect":
      return {
        ...shape,
        x: Math.min(origin.x, point.x),
        y: Math.min(origin.y, point.y),
        width: Math.abs(point.x - origin.x),
        height: Math.abs(point.y - origin.y),
      };
    case "arrow":
      return { ...shape, x2: point.x, y2: point.y };
    case "freehand":
      return { ...shape, points: [...shape.points, point] };
    // A pin's position is fixed at the press point; dragging after placing it does nothing.
    case "pin":
      return shape;
    // Unreachable: a text shape is never assigned to the draft (see beginStroke). Required for
    // the switch to stay exhaustive over MarkupShape.
    case "text":
      return shape;
  }
}

// A stroke that never moved paints nothing meaningful, so it is dropped rather than left in
// the shape list where Undo would have to be pressed to get rid of an invisible mark.
function isDegenerate(shape: MarkupShape): boolean {
  switch (shape.kind) {
    case "rect":
      return shape.width === 0 || shape.height === 0;
    case "arrow":
      return shape.x1 === shape.x2 && shape.y1 === shape.y2;
    // Geometric, not a point count: simplifyFreehand leaves a two-point array untouched, so a
    // press plus a single pointermove that never left the press point would otherwise commit a
    // zero-length stroke the round linecap paints as a stray dot.
    case "freehand":
      return shape.points.every((point) => point.x === shape.points[0].x && point.y === shape.points[0].y);
    // A pin is meaningful even without a drag — a single click is exactly how it's placed.
    case "pin":
      return false;
    // Unreachable: text shapes are created and committed through updateText/commitText, never
    // through the begin/extend/end draft pipeline this guards.
    case "text":
      return false;
  }
}

// Owns the markup editing state for a single screenshot. Points are in natural image pixels;
// converting from pointer coordinates is the drawing surface's job (ScreenshotMarkupCanvas).
export function useMarkupEditor(): MarkupEditor {
  const [tool, setTool] = useState<MarkupTool>("rect");
  const [color, setColor] = useState<MarkupColor>(DEFAULT_MARKUP_COLOR);
  const [strokeWidth, setStrokeWidth] = useState<MarkupStrokeWidth>(DEFAULT_MARKUP_STROKE_WIDTH);
  const [shapes, setShapes] = useState<MarkupShape[]>([]);
  const [redoStack, setRedoStack] = useState<MarkupShape[]>([]);
  const [draft, setDraft] = useState<MarkupShape | null>(null);
  const [editingTextIndex, setEditingTextIndex] = useState<number | null>(null);
  const originRef = useRef<MarkupPoint>({ x: 0, y: 0 });
  // The in-flight stroke is mirrored into a ref because extend and end must act on what the
  // previous call produced, not on whatever the last committed render happens to hold: a
  // begin/extend/end burst inside one task would otherwise read a stale draft and drop the
  // shape silently.
  const draftRef = useRef<MarkupShape | null>(null);

  function updateDraft(next: MarkupShape | null): void {
    draftRef.current = next;
    setDraft(next);
  }

  function beginStroke(point: MarkupPoint): void {
    // Text has no drag phase: a click drops an empty text shape and immediately opens it for
    // editing, rather than going through the draft pipeline the drag tools use.
    if (tool === "text") {
      const index = shapes.length;
      setShapes((existing) => [...existing, { kind: "text", x: point.x, y: point.y, text: "", color }]);
      setEditingTextIndex(index);
      return;
    }
    originRef.current = point;
    updateDraft(startShape(tool, point, color, strokeWidth));
  }

  function extendStroke(point: MarkupPoint): void {
    const current = draftRef.current;
    if (!current) return;
    updateDraft(extendShape(current, point, originRef.current));
  }

  function endStroke(): void {
    const current = draftRef.current;
    updateDraft(null);
    if (!current) return;
    const shape: MarkupShape = current.kind === "freehand" ? { ...current, points: simplifyFreehand(current.points) } : current;
    if (isDegenerate(shape)) return;
    setShapes((existing) => [...existing, shape]);
    setRedoStack([]);
  }

  // A cancelled interaction — palm rejection, a gesture the OS took over — never happened, so
  // the partial shape is thrown away. A pending text edit is discarded the same way.
  function cancelStroke(): void {
    updateDraft(null);
    if (editingTextIndex !== null) cancelText();
  }

  function updateText(text: string): void {
    const index = editingTextIndex;
    if (index === null) return;
    const truncated = text.slice(0, MARKUP_TEXT_MAX_LENGTH);
    setShapes((existing) => existing.map((shape, i) => (i === index && shape.kind === "text" ? { ...shape, text: truncated } : shape)));
  }

  // Blank text is discarded rather than left in the list as an invisible mark Undo would have
  // to clear. Only a kept, non-blank text is a real commit, so the redo stack is cleared here —
  // not on placement — the same way the redo stack survives cancelling a drag tool's stroke.
  function commitText(): void {
    const index = editingTextIndex;
    if (index === null) return;
    const shape = shapes[index];
    if (shape?.kind === "text" && shape.text.trim() === "") {
      setShapes([...shapes.slice(0, index), ...shapes.slice(index + 1)]);
    } else {
      setRedoStack([]);
    }
    setEditingTextIndex(null);
  }

  function cancelText(): void {
    const index = editingTextIndex;
    if (index === null) return;
    setShapes((existing) => [...existing.slice(0, index), ...existing.slice(index + 1)]);
    setEditingTextIndex(null);
  }

  function undo(): void {
    if (shapes.length === 0) return;
    const removed = shapes[shapes.length - 1];
    setShapes(shapes.slice(0, -1));
    setRedoStack([...redoStack, removed]);
  }

  function redo(): void {
    if (redoStack.length === 0) return;
    const restored = redoStack[redoStack.length - 1];
    setRedoStack(redoStack.slice(0, -1));
    setShapes([...shapes, restored]);
  }

  function clear(): void {
    setShapes([]);
    setRedoStack([]);
  }

  return {
    tool,
    color,
    strokeWidth,
    shapes,
    draft,
    editingTextIndex,
    canUndo: shapes.length > 0,
    canRedo: redoStack.length > 0,
    setTool,
    setColor,
    setStrokeWidth,
    beginStroke,
    extendStroke,
    endStroke,
    cancelStroke,
    updateText,
    commitText,
    cancelText,
    undo,
    redo,
    clear,
  };
}
