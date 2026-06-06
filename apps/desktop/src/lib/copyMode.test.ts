import { describe, it, expect } from "vitest";
import {
  enterCopyMode,
  reduceCopyMode,
  selectionRange,
  xtermSelectArgs,
  mapCopyKey,
  INACTIVE,
} from "./copyMode";

const grid = { rows: 10, cols: 20 };

describe("enterCopyMode", () => {
  it("activates with the cursor at the bottom-left of the viewport and no anchor", () => {
    const s = enterCopyMode(grid);
    expect(s.active).toBe(true);
    expect(s.cursor).toEqual({ row: grid.rows - 1, col: 0 });
    expect(s.anchor).toBeNull();
  });
});

describe("reduceCopyMode motions", () => {
  const mid = { active: true, cursor: { row: 5, col: 5 }, anchor: null };

  it("moves left/right/up/down by one cell", () => {
    expect(reduceCopyMode(mid, "left", grid).state.cursor).toEqual({ row: 5, col: 4 });
    expect(reduceCopyMode(mid, "right", grid).state.cursor).toEqual({ row: 5, col: 6 });
    expect(reduceCopyMode(mid, "up", grid).state.cursor).toEqual({ row: 4, col: 5 });
    expect(reduceCopyMode(mid, "down", grid).state.cursor).toEqual({ row: 6, col: 5 });
  });

  it("re-clamps a stale out-of-bounds cursor after the viewport shrinks", () => {
    // Cursor was valid in a taller/wider viewport; grid is now 10x20.
    const stale = { active: true, cursor: { row: 40, col: 99 }, anchor: null };
    expect(reduceCopyMode(stale, "left", grid).state.cursor).toEqual({ row: 9, col: 18 });
  });

  it("preserves the visual anchor while moving", () => {
    const visual = { active: true, cursor: { row: 3, col: 3 }, anchor: { row: 1, col: 1 } };
    expect(reduceCopyMode(visual, "down", grid).state.anchor).toEqual({ row: 1, col: 1 });
  });

  it("clamps at the viewport edges", () => {
    const tl = { active: true, cursor: { row: 0, col: 0 }, anchor: null };
    expect(reduceCopyMode(tl, "up", grid).state.cursor).toEqual({ row: 0, col: 0 });
    expect(reduceCopyMode(tl, "left", grid).state.cursor).toEqual({ row: 0, col: 0 });
    const br = { active: true, cursor: { row: 9, col: 19 }, anchor: null };
    expect(reduceCopyMode(br, "down", grid).state.cursor).toEqual({ row: 9, col: 19 });
    expect(reduceCopyMode(br, "right", grid).state.cursor).toEqual({ row: 9, col: 19 });
  });

  it("jumps to top/bottom rows and line start/end", () => {
    expect(reduceCopyMode(mid, "top", grid).state.cursor).toEqual({ row: 0, col: 5 });
    expect(reduceCopyMode(mid, "bottom", grid).state.cursor).toEqual({ row: 9, col: 5 });
    expect(reduceCopyMode(mid, "lineStart", grid).state.cursor).toEqual({ row: 5, col: 0 });
    expect(reduceCopyMode(mid, "lineEnd", grid).state.cursor).toEqual({ row: 5, col: 19 });
  });
});

describe("reduceCopyMode visual + yank + exit", () => {
  it("toggleVisual sets the anchor to the cursor, and toggling again clears it", () => {
    const s = { active: true, cursor: { row: 3, col: 4 }, anchor: null };
    const withAnchor = reduceCopyMode(s, "toggleVisual", grid).state;
    expect(withAnchor.anchor).toEqual({ row: 3, col: 4 });
    expect(reduceCopyMode(withAnchor, "toggleVisual", grid).state.anchor).toBeNull();
  });

  it("yank signals yank+exit and resets state", () => {
    const s = { active: true, cursor: { row: 1, col: 1 }, anchor: { row: 0, col: 0 } };
    const r = reduceCopyMode(s, "yank", grid);
    expect(r.yank).toBe(true);
    expect(r.exit).toBe(true);
    expect(r.state).toEqual(INACTIVE);
  });

  it("exit signals exit and resets state", () => {
    const s = { active: true, cursor: { row: 1, col: 1 }, anchor: { row: 0, col: 0 } };
    const r = reduceCopyMode(s, "exit", grid);
    expect(r.exit).toBe(true);
    expect(r.yank).toBe(false);
    expect(r.state).toEqual(INACTIVE);
  });
});

describe("mapCopyKey", () => {
  it("maps vim and arrow motions", () => {
    expect(mapCopyKey("h")).toBe("left");
    expect(mapCopyKey("ArrowLeft")).toBe("left");
    expect(mapCopyKey("l")).toBe("right");
    expect(mapCopyKey("ArrowRight")).toBe("right");
    expect(mapCopyKey("k")).toBe("up");
    expect(mapCopyKey("ArrowUp")).toBe("up");
    expect(mapCopyKey("j")).toBe("down");
    expect(mapCopyKey("ArrowDown")).toBe("down");
  });

  it("maps jumps, visual, yank and exit", () => {
    expect(mapCopyKey("g")).toBe("top");
    expect(mapCopyKey("G")).toBe("bottom");
    expect(mapCopyKey("0")).toBe("lineStart");
    expect(mapCopyKey("$")).toBe("lineEnd");
    expect(mapCopyKey("v")).toBe("toggleVisual");
    expect(mapCopyKey("y")).toBe("yank");
    expect(mapCopyKey("Escape")).toBe("exit");
    expect(mapCopyKey("q")).toBe("exit");
  });

  it("returns null for unbound keys", () => {
    expect(mapCopyKey("z")).toBeNull();
    expect(mapCopyKey("Enter")).toBeNull();
  });
});

describe("selectionRange", () => {
  it("is the single cursor cell when there is no anchor", () => {
    const s = { active: true, cursor: { row: 2, col: 3 }, anchor: null };
    expect(selectionRange(s, grid)).toEqual({ startRow: 2, startCol: 3, length: 1 });
  });

  it("spans anchor→cursor on one row inclusively", () => {
    const s = { active: true, cursor: { row: 4, col: 7 }, anchor: { row: 4, col: 2 } };
    expect(selectionRange(s, grid)).toEqual({ startRow: 4, startCol: 2, length: 6 });
  });

  it("orders endpoints regardless of direction and wraps across rows", () => {
    // anchor below/after the cursor — must normalise to the earlier cell first.
    const s = { active: true, cursor: { row: 1, col: 5 }, anchor: { row: 2, col: 3 } };
    // start (1,5) → end (2,3): (2-1)*20 + (3-5) + 1 = 20 - 2 + 1 = 19
    expect(selectionRange(s, grid)).toEqual({ startRow: 1, startCol: 5, length: 19 });
  });
});

describe("xtermSelectArgs", () => {
  it("offsets the start row by the buffer's viewport top (baseY)", () => {
    const s = { active: true, cursor: { row: 2, col: 3 }, anchor: { row: 2, col: 6 } };
    expect(xtermSelectArgs(s, grid, 100)).toEqual({ col: 3, row: 102, length: 4 });
  });
});
