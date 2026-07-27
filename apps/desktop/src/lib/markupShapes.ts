export type MarkupPoint = { x: number; y: number };

export type MarkupShape =
  | { kind: "rect"; x: number; y: number; width: number; height: number }
  | { kind: "arrow"; x1: number; y1: number; x2: number; y2: number }
  | { kind: "freehand"; points: MarkupPoint[] };

// Single source of stroke styling for both renderers: the live SVG overlay (#227) and the
// canvas replay used for export (compositeMarkup.ts). The colour is the accent orange the
// grab overlay already highlights armed elements with (grab_overlay.js).
export const MARKUP_STROKE = {
  color: "#f97316",
  width: 3,
  arrowHeadSize: 14,
} as const;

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

export function svgPathForShape(shape: MarkupShape): string {
  switch (shape.kind) {
    case "rect": {
      const right = shape.x + shape.width;
      const bottom = shape.y + shape.height;
      return `M ${coord(shape.x)} ${coord(shape.y)} H ${coord(right)} V ${coord(bottom)} H ${coord(shape.x)} Z`;
    }
    case "arrow": {
      const [barbA, barbB] = arrowHeadPoints(shape.x1, shape.y1, shape.x2, shape.y2, MARKUP_STROKE.arrowHeadSize);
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
