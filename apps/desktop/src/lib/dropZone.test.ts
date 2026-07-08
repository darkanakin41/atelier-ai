import { describe, it, expect } from "vitest";
import { computeDropZone, type RectLike } from "@/lib/dropZone";

const over: RectLike = { left: 0, top: 0, width: 100, height: 100 };

function activeAt(x: number, y: number, size = 10): RectLike {
  return { left: x - size / 2, top: y - size / 2, width: size, height: size };
}

describe("computeDropZone", () => {
  it("returns center when the active rect's center is within the middle 50%", () => {
    expect(computeDropZone(over, activeAt(50, 50))).toBe("center");
    expect(computeDropZone(over, activeAt(30, 60))).toBe("center");
  });

  it("returns left/right when the horizontal offset dominates", () => {
    expect(computeDropZone(over, activeAt(5, 50))).toBe("left");
    expect(computeDropZone(over, activeAt(95, 50))).toBe("right");
  });

  it("returns top/bottom when the vertical offset dominates", () => {
    expect(computeDropZone(over, activeAt(50, 5))).toBe("top");
    expect(computeDropZone(over, activeAt(50, 95))).toBe("bottom");
  });

  it("picks the larger-magnitude axis when both offsets are outside the center band", () => {
    // dx = -0.4 (|.4|), dy = 0.1 (|.1|) → horizontal dominates → left
    expect(computeDropZone(over, activeAt(10, 60))).toBe("left");
    // dx = 0.1, dy = 0.4 → vertical dominates → bottom
    expect(computeDropZone(over, activeAt(60, 90))).toBe("bottom");
  });

  it("does not divide by zero when overRect has no area", () => {
    const empty: RectLike = { left: 10, top: 10, width: 0, height: 0 };
    expect(computeDropZone(empty, activeAt(10, 10))).toBe("center");
  });
});
