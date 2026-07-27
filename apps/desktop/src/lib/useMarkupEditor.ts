import { useRef, useState } from "react";
import { simplifyFreehand, type MarkupPoint, type MarkupShape } from "@/lib/markupShapes";

export type MarkupTool = MarkupShape["kind"];

export type MarkupEditor = {
  tool: MarkupTool;
  shapes: MarkupShape[];
  draft: MarkupShape | null;
  setTool: (tool: MarkupTool) => void;
  beginStroke: (point: MarkupPoint) => void;
  extendStroke: (point: MarkupPoint) => void;
  endStroke: () => void;
  cancelStroke: () => void;
  undo: () => void;
  clear: () => void;
};

function startShape(tool: MarkupTool, point: MarkupPoint): MarkupShape {
  switch (tool) {
    case "rect":
      return { kind: "rect", x: point.x, y: point.y, width: 0, height: 0 };
    case "arrow":
      return { kind: "arrow", x1: point.x, y1: point.y, x2: point.x, y2: point.y };
    case "freehand":
      return { kind: "freehand", points: [point] };
  }
}

function extendShape(shape: MarkupShape, point: MarkupPoint, origin: MarkupPoint): MarkupShape {
  switch (shape.kind) {
    // Normalised against the press point so dragging up or left still yields a positive-extent
    // rect rather than one the renderers would draw inside out.
    case "rect":
      return {
        kind: "rect",
        x: Math.min(origin.x, point.x),
        y: Math.min(origin.y, point.y),
        width: Math.abs(point.x - origin.x),
        height: Math.abs(point.y - origin.y),
      };
    case "arrow":
      return { ...shape, x2: point.x, y2: point.y };
    case "freehand":
      return { kind: "freehand", points: [...shape.points, point] };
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
  }
}

// Owns the markup editing state for a single screenshot. Points are in natural image pixels;
// converting from pointer coordinates is the drawing surface's job (ScreenshotMarkupCanvas).
export function useMarkupEditor(): MarkupEditor {
  const [tool, setTool] = useState<MarkupTool>("rect");
  const [shapes, setShapes] = useState<MarkupShape[]>([]);
  const [draft, setDraft] = useState<MarkupShape | null>(null);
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
    originRef.current = point;
    updateDraft(startShape(tool, point));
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
    const shape: MarkupShape = current.kind === "freehand" ? { kind: "freehand", points: simplifyFreehand(current.points) } : current;
    if (!isDegenerate(shape)) setShapes((existing) => [...existing, shape]);
  }

  // A cancelled interaction — palm rejection, a gesture the OS took over — never happened, so
  // the partial shape is thrown away rather than committed: with no redo, baking a half-drawn
  // mark into the list would leave Undo as the only way out.
  function cancelStroke(): void {
    updateDraft(null);
  }

  function undo(): void {
    setShapes((existing) => existing.slice(0, -1));
  }

  function clear(): void {
    setShapes([]);
  }

  return { tool, shapes, draft, setTool, beginStroke, extendStroke, endStroke, cancelStroke, undo, clear };
}
