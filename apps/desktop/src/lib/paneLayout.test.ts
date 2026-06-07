import { describe, it, expect } from "vitest";
import type { LeafNode, SplitNode } from "@/lib/workspaceTypes";
import { computeLayout, spanToCss, spanToPx, PANE_GAP_PX } from "@/lib/paneLayout";

const leaf = (id: string): LeafNode => ({
  id: `n-${id}`,
  type: "leaf",
  session: { sessionId: id, kind: "agent", status: "working" },
});

describe("spanToCss", () => {
  it("renders a pure percentage", () => {
    expect(spanToCss({ pct: 50, px: 0 })).toBe("50%");
  });

  it("renders a pure pixel value", () => {
    expect(spanToCss({ pct: 0, px: 4 })).toBe("4px");
  });

  it("renders a calc with a positive offset", () => {
    expect(spanToCss({ pct: 50, px: 2 })).toBe("calc(50% + 2px)");
  });

  it("renders a calc with a negative offset", () => {
    expect(spanToCss({ pct: 50, px: -2 })).toBe("calc(50% - 2px)");
  });
});

describe("spanToPx", () => {
  it("resolves pct + px against a container size", () => {
    expect(spanToPx({ pct: 50, px: -2 }, 800)).toBe(398);
    expect(spanToPx({ pct: 100, px: 0 }, 800)).toBe(800);
  });

  it("returns the px term when the container is zero", () => {
    expect(spanToPx({ pct: 50, px: 7 }, 0)).toBe(7);
  });

  it("ignores the container for a pure-px span", () => {
    expect(spanToPx({ pct: 0, px: 10 }, 800)).toBe(10);
  });
});

describe("computeLayout", () => {
  it("places a bare leaf at the full rect with no handles", () => {
    const { cells, handles } = computeLayout(leaf("a"));
    expect(cells).toHaveLength(1);
    expect(cells[0].leaf.session.sessionId).toBe("a");
    expect(cells[0].rect).toEqual({
      left: { pct: 0, px: 0 },
      top: { pct: 0, px: 0 },
      width: { pct: 100, px: 0 },
      height: { pct: 100, px: 0 },
    });
    expect(handles).toHaveLength(0);
  });

  it("splits a horizontal pair evenly with a gap between them", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const { cells, handles } = computeLayout(tree);

    expect(cells.map((c) => c.leaf.session.sessionId)).toEqual(["a", "b"]);
    // Each pane is 50% minus half the single gap.
    expect(cells[0].rect.left).toEqual({ pct: 0, px: 0 });
    expect(cells[0].rect.width).toEqual({ pct: 50, px: -PANE_GAP_PX / 2 });
    expect(cells[1].rect.left).toEqual({ pct: 50, px: PANE_GAP_PX / 2 });
    expect(cells[1].rect.width).toEqual({ pct: 50, px: -PANE_GAP_PX / 2 });
    // Both panes keep full height in a horizontal split.
    expect(cells[0].rect.height).toEqual({ pct: 100, px: 0 });

    expect(handles).toHaveLength(1);
    expect(handles[0]).toMatchObject({
      splitId: "s1", index: 0, orientation: "horizontal",
      // The drag denominator is the space panes share — the axis minus the gap.
      availSpan: { pct: 100, px: -PANE_GAP_PX },
    });
    expect(handles[0].rect.left).toEqual({ pct: 50, px: -PANE_GAP_PX / 2 });
    expect(handles[0].rect.width).toEqual({ pct: 0, px: PANE_GAP_PX });
  });

  it("accumulates gaps across a flat 3-way split", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b"), leaf("c")], sizes: [0.5, 0.25, 0.25],
    };
    const { cells, handles } = computeLayout(tree);

    // avail = 100% - 2 gaps; offsets accumulate one gap per preceding pane.
    expect(cells[0].rect.left).toEqual({ pct: 0, px: 0 });
    expect(cells[0].rect.width).toEqual({ pct: 50, px: -PANE_GAP_PX });
    expect(cells[1].rect.left).toEqual({ pct: 50, px: 0 });
    expect(cells[1].rect.width).toEqual({ pct: 25, px: -PANE_GAP_PX / 2 });
    expect(cells[2].rect.left).toEqual({ pct: 75, px: PANE_GAP_PX / 2 });
    expect(cells[2].rect.width).toEqual({ pct: 25, px: -PANE_GAP_PX / 2 });

    expect(handles).toHaveLength(2);
    expect(handles.map((h) => h.index)).toEqual([0, 1]);
    expect(handles[1].rect.left).toEqual({ pct: 75, px: -PANE_GAP_PX / 2 });
    // Three panes share two gaps, so the denominator drops both.
    expect(handles[0].availSpan).toEqual({ pct: 100, px: -2 * PANE_GAP_PX });
  });

  it("splits a vertical pair along the height axis", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "vertical",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const { cells, handles } = computeLayout(tree);
    expect(cells[0].rect.height).toEqual({ pct: 50, px: -PANE_GAP_PX / 2 });
    expect(cells[0].rect.width).toEqual({ pct: 100, px: 0 });
    expect(handles[0].orientation).toBe("vertical");
    expect(handles[0].rect.height).toEqual({ pct: 0, px: PANE_GAP_PX });
  });

  it("flattens a nested tree into one cell per leaf", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [
        leaf("a"),
        { id: "s2", type: "split", direction: "vertical", children: [leaf("b"), leaf("c")], sizes: [0.5, 0.5] },
      ],
      sizes: [0.5, 0.5],
    };
    const { cells, handles } = computeLayout(tree);
    expect(cells.map((c) => c.leaf.session.sessionId).sort()).toEqual(["a", "b", "c"]);
    // The nested split's children sit inside the right half: their left offset
    // carries the parent gap, so the nested rect is not full-width.
    const b = cells.find((c) => c.leaf.session.sessionId === "b")!;
    expect(b.rect.left).toEqual({ pct: 50, px: PANE_GAP_PX / 2 });
    expect(b.rect.height).toEqual({ pct: 50, px: -PANE_GAP_PX / 2 });
    // One handle for the outer split, one for the inner.
    expect(handles).toHaveLength(2);
    const inner = handles.find((h) => h.splitId === "s2")!;
    expect(inner.orientation).toBe("vertical");
    // The inner split divides the right half's full height, so its drag
    // denominator is the height axis minus the inner gap — not the outer width.
    expect(inner.availSpan).toEqual({ pct: 100, px: -PANE_GAP_PX });
  });

  it("honours uneven sizes", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.25, 0.75],
    };
    const { cells } = computeLayout(tree);
    // The gap is split proportionally to each pane's fraction.
    expect(cells[0].rect.width).toEqual({ pct: 25, px: -PANE_GAP_PX * 0.25 });
    expect(cells[1].rect.width).toEqual({ pct: 75, px: -PANE_GAP_PX * 0.75 });
  });
});
