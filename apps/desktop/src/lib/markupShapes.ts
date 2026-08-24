export type MarkupPoint = { x: number; y: number };

export type MarkupColor = "orange" | "red" | "blue";

// Single source of the three-colour palette (deliberately small, not a full picker) for both
// renderers: the live SVG overlay (ScreenshotMarkupCanvas) and the canvas replay used for
// export (compositeMarkup.ts). Orange is the accent the grab overlay already highlights armed
// elements with (grab_overlay.js).
export const MARKUP_COLORS: Record<MarkupColor, string> = {
  orange: "#f97316",
  red: "#ef4444",
  blue: "#3b82f6",
};

export const DEFAULT_MARKUP_COLOR: MarkupColor = "orange";

// Two stroke widths, not a slider — thin for precise call-outs, thick for marks that need to
// read at a glance.
export type MarkupStrokeWidth = 2 | 5;

export const MARKUP_STROKE_WIDTHS: MarkupStrokeWidth[] = [2, 5];

export const DEFAULT_MARKUP_STROKE_WIDTH: MarkupStrokeWidth = 2;

export const MARKUP_ARROW_HEAD_SIZE = 14;

export const MARKUP_PIN_RADIUS = 10;

export const MARKUP_TEXT_FONT_SIZE = 16;

// A screenshot annotation is a call-out, not a comment field — this keeps it that length even
// though nothing downstream would break on a longer string.
export const MARKUP_TEXT_MAX_LENGTH = 200;

type MarkupStrokeStyle = { color: MarkupColor; strokeWidth: MarkupStrokeWidth };

export type MarkupShape =
  | ({ kind: "rect"; x: number; y: number; width: number; height: number } & MarkupStrokeStyle)
  | ({ kind: "arrow"; x1: number; y1: number; x2: number; y2: number } & MarkupStrokeStyle)
  | ({ kind: "freehand"; points: MarkupPoint[] } & MarkupStrokeStyle)
  | { kind: "pin"; x: number; y: number; color: MarkupColor }
  | { kind: "text"; x: number; y: number; text: string; color: MarkupColor };

// The subset of shapes svgPathForShape traces as a single stroked path — pins and text are
// drawn as their own SVG/canvas primitives instead (see ScreenshotMarkupCanvas and
// compositeMarkup.ts).
export type MarkupStrokeShape = Extract<MarkupShape, { kind: "rect" | "arrow" | "freehand" }>;

// Pointer moves fire far more often than a stroke needs; anything closer than this to the
// previously kept point is noise that only inflates the shape array and the exported path.
export const MARKUP_FREEHAND_TOLERANCE = 2;

const ARROW_HEAD_SPREAD = Math.PI / 7;

// Shapes are stored in natural image pixels, which for a device-pixel-sized crop means
// values with meaningless sub-pixel precision. Two decimals keeps paths short and the
// output deterministic.
function coord(value: number): string {
  return String(Math.round(value * 100) / 100);
}

// Returns the two barb endpoints of the arrowhead at (x2, y2). The head is clamped to the
// shaft length so a short drag can't project barbs back past the arrow's own origin; at zero
// length it collapses onto the tip, which the round linecap paints as a dot.
export function arrowHeadPoints(x1: number, y1: number, x2: number, y2: number, size: number): [MarkupPoint, MarkupPoint] {
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length === 0) {
    return [
      { x: x2, y: y2 },
      { x: x2, y: y2 },
    ];
  }
  const head = Math.min(size, length);
  const angle = Math.atan2(y2 - y1, x2 - x1);
  return [
    { x: x2 - head * Math.cos(angle - ARROW_HEAD_SPREAD), y: y2 - head * Math.sin(angle - ARROW_HEAD_SPREAD) },
    { x: x2 - head * Math.cos(angle + ARROW_HEAD_SPREAD), y: y2 - head * Math.sin(angle + ARROW_HEAD_SPREAD) },
  ];
}

// The point sequence a freehand stroke's line segments run through, after its leading moveto.
// A single-point stroke yields a zero-length segment, which the round linecap both renderers
// use paints as a dot — a lone moveto would paint nothing at all.
export function freehandSegments(points: MarkupPoint[]): MarkupPoint[] {
  const rest = points.slice(1);
  return rest.length === 0 ? points.slice(0, 1) : rest;
}

export function svgPathForShape(shape: MarkupStrokeShape): string {
  switch (shape.kind) {
    case "rect": {
      const right = shape.x + shape.width;
      const bottom = shape.y + shape.height;
      return `M ${coord(shape.x)} ${coord(shape.y)} H ${coord(right)} V ${coord(bottom)} H ${coord(shape.x)} Z`;
    }
    case "arrow": {
      const [barbA, barbB] = arrowHeadPoints(shape.x1, shape.y1, shape.x2, shape.y2, MARKUP_ARROW_HEAD_SIZE);
      const tip = `${coord(shape.x2)} ${coord(shape.y2)}`;
      return `M ${coord(shape.x1)} ${coord(shape.y1)} L ${tip} M ${coord(barbA.x)} ${coord(barbA.y)} L ${tip} L ${coord(barbB.x)} ${coord(barbB.y)}`;
    }
    case "freehand": {
      if (shape.points.length === 0) return "";
      const first = shape.points[0];
      const segments = freehandSegments(shape.points);
      return `M ${coord(first.x)} ${coord(first.y)}${segments.map((point) => ` L ${coord(point.x)} ${coord(point.y)}`).join("")}`;
    }
  }
}

// Drops points closer than `tolerance` to the previously kept point. The first and last
// points always survive so the stroke keeps its exact start and end.
export function simplifyFreehand(points: MarkupPoint[], tolerance: number = MARKUP_FREEHAND_TOLERANCE): MarkupPoint[] {
  if (points.length <= 2) return [...points];

  const kept: MarkupPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const previous = kept[kept.length - 1];
    if (Math.hypot(points[i].x - previous.x, points[i].y - previous.y) >= tolerance) {
      kept.push(points[i]);
    }
  }
  kept.push(points[points.length - 1]);
  return kept;
}

// The 1-based ordinal of the pin at `index` among all pins at or before it in `shapes`. Pins
// are numbered by position rather than a stored id, so removing an earlier pin (undo, or a
// future delete) renumbers the rest without leaving a gap.
export function pinNumber(shapes: MarkupShape[], index: number): number {
  let count = 0;
  for (let i = 0; i <= index; i += 1) {
    if (shapes[i]?.kind === "pin") count += 1;
  }
  return count;
}
