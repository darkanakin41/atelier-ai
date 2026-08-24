import { describe, it, expect } from "vitest";
import {
  MARKUP_ARROW_HEAD_SIZE,
  MARKUP_COLORS,
  MARKUP_FREEHAND_TOLERANCE,
  MARKUP_STROKE_WIDTHS,
  arrowHeadPoints,
  freehandSegments,
  pinNumber,
  simplifyFreehand,
  svgPathForShape,
  type MarkupShape,
} from "./markupShapes";

describe("MARKUP_COLORS", () => {
  it("keeps the palette deliberately small — three colours", () => {
    expect(Object.keys(MARKUP_COLORS)).toHaveLength(3);
  });

  it("uses the grab overlay's accent orange", () => {
    expect(MARKUP_COLORS.orange).toBe("#f97316");
  });
});

describe("MARKUP_STROKE_WIDTHS", () => {
  it("offers exactly two widths, not a slider", () => {
    expect(MARKUP_STROKE_WIDTHS).toEqual([2, 5]);
  });
});

describe("arrowHeadPoints", () => {
  it("places both barbs behind the tip, symmetric about the shaft", () => {
    const [a, b] = arrowHeadPoints(0, 0, 100, 0, 14);
    expect(a.x).toBeCloseTo(b.x, 6);
    expect(a.x).toBeLessThan(100);
    expect(a.y).toBeCloseTo(-b.y, 6);
    expect(a.y).not.toBeCloseTo(0, 6);
  });

  it("collapses both barbs onto the tip for a zero-length arrow", () => {
    expect(arrowHeadPoints(40, 50, 40, 50, 14)).toEqual([
      { x: 40, y: 50 },
      { x: 40, y: 50 },
    ]);
  });

  it("clamps the head to the shaft so short arrows keep their barbs ahead of the origin", () => {
    const [a, b] = arrowHeadPoints(0, 0, 10, 0, 14);
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(Math.hypot(10 - a.x, -a.y)).toBeCloseTo(10, 6);
  });

  it("rotates with the shaft direction", () => {
    const [a, b] = arrowHeadPoints(0, 0, 0, 100, 14);
    expect(a.y).toBeLessThan(100);
    expect(b.y).toBeLessThan(100);
    expect(a.x).toBeCloseTo(-b.x, 6);
  });
});

describe("freehandSegments", () => {
  it("returns every point after the first for a multi-point stroke", () => {
    expect(
      freehandSegments([
        { x: 1, y: 1 },
        { x: 2, y: 2 },
        { x: 3, y: 3 },
      ]),
    ).toEqual([
      { x: 2, y: 2 },
      { x: 3, y: 3 },
    ]);
  });

  it("repeats the sole point of a single-point stroke so it renders as a dot", () => {
    expect(freehandSegments([{ x: 4, y: 5 }])).toEqual([{ x: 4, y: 5 }]);
  });

  it("returns nothing for an empty stroke", () => {
    expect(freehandSegments([])).toEqual([]);
  });
});

describe("svgPathForShape", () => {
  it("traces a closed box for a rectangle", () => {
    expect(svgPathForShape({ kind: "rect", x: 10, y: 20, width: 30, height: 40, color: "orange", strokeWidth: 2 })).toBe(
      "M 10 20 H 40 V 60 H 10 Z",
    );
  });

  it("handles a rectangle dragged up and to the left (negative extents)", () => {
    expect(svgPathForShape({ kind: "rect", x: 40, y: 60, width: -30, height: -40, color: "orange", strokeWidth: 2 })).toBe(
      "M 40 60 H 10 V 20 H 40 Z",
    );
  });

  it("rounds coordinates to two decimals", () => {
    expect(svgPathForShape({ kind: "rect", x: 10.123456, y: 0, width: 1, height: 1, color: "orange", strokeWidth: 2 })).toBe(
      "M 10.12 0 H 11.12 V 1 H 10.12 Z",
    );
  });

  it("draws an arrow shaft plus a two-barb head sized by MARKUP_ARROW_HEAD_SIZE", () => {
    const [a, b] = arrowHeadPoints(0, 0, 100, 0, MARKUP_ARROW_HEAD_SIZE);
    const round = (v: number) => Math.round(v * 100) / 100;
    expect(svgPathForShape({ kind: "arrow", x1: 0, y1: 0, x2: 100, y2: 0, color: "orange", strokeWidth: 2 })).toBe(
      `M 0 0 L 100 0 M ${round(a.x)} ${round(a.y)} L 100 0 L ${round(b.x)} ${round(b.y)}`,
    );
  });

  it("degenerates a zero-length arrow to a point with no head", () => {
    expect(svgPathForShape({ kind: "arrow", x1: 7, y1: 9, x2: 7, y2: 9, color: "orange", strokeWidth: 2 })).toBe(
      "M 7 9 L 7 9 M 7 9 L 7 9 L 7 9",
    );
  });

  it("chains freehand points into linetos", () => {
    expect(
      svgPathForShape({
        kind: "freehand",
        points: [
          { x: 1, y: 2 },
          { x: 3, y: 4 },
          { x: 5, y: 6 },
        ],
        color: "orange",
        strokeWidth: 2,
      }),
    ).toBe("M 1 2 L 3 4 L 5 6");
  });

  it("emits a zero-length segment for a single-point freehand stroke so it renders as a dot", () => {
    expect(svgPathForShape({ kind: "freehand", points: [{ x: 8, y: 9 }], color: "orange", strokeWidth: 2 })).toBe("M 8 9 L 8 9");
  });

  it("returns an empty path for a freehand stroke with no points", () => {
    expect(svgPathForShape({ kind: "freehand", points: [], color: "orange", strokeWidth: 2 })).toBe("");
  });
});

describe("simplifyFreehand", () => {
  it("returns a copy of a stroke with two or fewer points untouched", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.1, y: 0.1 },
    ];
    const result = simplifyFreehand(points, 5);
    expect(result).toEqual(points);
    expect(result).not.toBe(points);
  });

  it("handles empty and single-point strokes", () => {
    expect(simplifyFreehand([], 5)).toEqual([]);
    expect(simplifyFreehand([{ x: 1, y: 2 }], 5)).toEqual([{ x: 1, y: 2 }]);
  });

  it("drops sub-tolerance points", () => {
    expect(
      simplifyFreehand(
        [
          { x: 0, y: 0 },
          { x: 0.5, y: 0 },
          { x: 1, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: 0 },
        ],
        5,
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
    ]);
  });

  it("keeps the first and last point even when the whole stroke is sub-tolerance", () => {
    expect(
      simplifyFreehand(
        [
          { x: 0, y: 0 },
          { x: 0.2, y: 0 },
          { x: 0.4, y: 0 },
        ],
        5,
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 0.4, y: 0 },
    ]);
  });

  it("measures distance from the last kept point, not the previous input point", () => {
    expect(
      simplifyFreehand(
        [
          { x: 0, y: 0 },
          { x: 3, y: 0 },
          { x: 6, y: 0 },
          { x: 100, y: 0 },
        ],
        5,
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 6, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it("defaults the tolerance to MARKUP_FREEHAND_TOLERANCE", () => {
    const points = [
      { x: 0, y: 0 },
      { x: MARKUP_FREEHAND_TOLERANCE / 2, y: 0 },
      { x: 50, y: 0 },
    ];
    expect(simplifyFreehand(points)).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ]);
  });
});

describe("pinNumber", () => {
  it("numbers pins by position, ignoring other shape kinds", () => {
    const shapes: MarkupShape[] = [
      { kind: "rect", x: 0, y: 0, width: 1, height: 1, color: "orange", strokeWidth: 2 },
      { kind: "pin", x: 1, y: 1, color: "orange" },
      { kind: "text", x: 2, y: 2, text: "note", color: "orange" },
      { kind: "pin", x: 3, y: 3, color: "blue" },
    ];

    expect(pinNumber(shapes, 1)).toBe(1);
    expect(pinNumber(shapes, 3)).toBe(2);
  });

  it("renumbers the remaining pins when an earlier one is removed", () => {
    const withoutFirstPin: MarkupShape[] = [{ kind: "pin", x: 3, y: 3, color: "blue" }];

    expect(pinNumber(withoutFirstPin, 0)).toBe(1);
  });
});
