import type { PaneNode, LeafNode, SplitDirection } from "@/lib/workspaceTypes";

// The resize handle sits inside this inter-pane gap.
export const PANE_GAP_PX = 4;

// {pct, px} pairs compose linearly under add/scale, so a nested tree flattens to
// plain CSS without ever measuring the DOM.
export type Span = { pct: number; px: number };

export type Rect = { left: Span; top: Span; width: Span; height: Span };

export type PaneCell = { leaf: LeafNode; rect: Rect };

export type PaneHandle = {
  splitId: string;
  index: number;
  orientation: "horizontal" | "vertical";
  rect: Rect;
  // The denominator for converting a drag's pixel delta into a size fraction:
  // the axis minus the inter-pane gaps, since panes share only that space.
  availSpan: Span;
  axis: SplitDirection;
};

export type PaneLayout = { cells: PaneCell[]; handles: PaneHandle[] };

const add = (a: Span, b: Span): Span => ({ pct: a.pct + b.pct, px: a.px + b.px });
const scale = (a: Span, k: number): Span => ({ pct: a.pct * k, px: a.px * k });

export function spanToCss({ pct, px }: Span): string {
  if (px === 0) return `${pct}%`;
  if (pct === 0) return `${px}px`;
  return `calc(${pct}% ${px < 0 ? "-" : "+"} ${Math.abs(px)}px)`;
}

export function spanToPx(span: Span, containerPx: number): number {
  return (span.pct / 100) * containerPx + span.px;
}

const FULL: Rect = {
  left: { pct: 0, px: 0 },
  top: { pct: 0, px: 0 },
  width: { pct: 100, px: 0 },
  height: { pct: 100, px: 0 },
};

// Flatten a pane tree into absolutely-positioned cells + resize handles. Panes
// render as stable siblings keyed by sessionId, so splitting/collapsing only
// changes geometry — it never reparents a live terminal (which would remount it
// and restart its PTY).
export function computeLayout(root: PaneNode): PaneLayout {
  const cells: PaneCell[] = [];
  const handles: PaneHandle[] = [];

  function walk(node: PaneNode, rect: Rect) {
    if (node.type === "leaf") {
      cells.push({ leaf: node, rect });
      return;
    }
    const horiz = node.direction === "horizontal";
    const n = node.children.length;
    const axisSpan = horiz ? rect.width : rect.height;
    const avail: Span = { pct: axisSpan.pct, px: axisSpan.px - (n - 1) * PANE_GAP_PX };
    let cursor: Span = horiz ? rect.left : rect.top;
    node.children.forEach((child, i) => {
      const len = scale(avail, node.sizes[i]);
      const childRect: Rect = horiz
        ? { ...rect, left: cursor, width: len }
        : { ...rect, top: cursor, height: len };
      walk(child, childRect);
      if (i < n - 1) {
        const start = add(cursor, len);
        handles.push({
          splitId: node.id,
          index: i,
          orientation: horiz ? "horizontal" : "vertical",
          axis: node.direction,
          availSpan: avail,
          rect: horiz
            ? { ...rect, left: start, width: { pct: 0, px: PANE_GAP_PX } }
            : { ...rect, top: start, height: { pct: 0, px: PANE_GAP_PX } },
        });
      }
      cursor = add(add(cursor, len), { pct: 0, px: PANE_GAP_PX });
    });
  }

  walk(root, FULL);
  return { cells, handles };
}
