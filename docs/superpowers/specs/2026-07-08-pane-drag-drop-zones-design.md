# Pane drag-and-drop zones

## Problem

Dragging a session pane to reorder it only works within its current split axis:
`moveLeaf` (in `paneTree.ts`) inserts the dragged leaf into the target's existing
parent split, using that parent's existing direction. There is no way to drop a
pane so that it lands *below* (or above) another pane unless they already share
a vertical split — dragging onto a pane in a horizontal row can only reorder it
left/right. There's also no drop-position feedback: the only visual cue is a
ring around the entire hovered pane, so the user can't tell where a drop will
land before releasing.

## Goals

- Support dropping a pane on any of the 4 edges of another pane (top / bottom /
  left / right), creating or extending a split in that direction regardless of
  the target's current axis.
- Support dropping on the center of a pane to swap the two panes' contents in
  place.
- Show a live overlay preview of the exact resulting drop area while dragging.

## Non-goals

- Keyboard-driven pane reordering (drag-and-drop only, matching today).
- Cross-workspace drag (dragging a pane from one workspace into another).
- Changing split-resize behavior (`ResizeHandle`, `resizeChild`) — unaffected.

## Architecture

Three additions layer on top of the existing `dnd-kit` (`useDraggable` /
`useDroppable`) setup and the `paneTree.ts` tree operations, without replacing
either.

### 1. Zone detection

While a pane is dragged over another pane, compute a 5-way zone — `top`,
`bottom`, `left`, `right`, or `center` — from the dragged pane's current
translated rect center relative to the hovered pane's rect. Both rects are
already available from `dnd-kit`'s `active`/`over` state during
`onDragMove`/`onDragOver`, so no raw pointer-event listeners are needed.

The center ~50% of the hovered pane (by area, computed independently on each
axis) is the `center` zone; the outer ~25% margin on each side maps to its
respective edge.

```ts
type DropZone = "top" | "bottom" | "left" | "right" | "center";

function computeDropZone(overRect: Rect, activeCenterX: number, activeCenterY: number): DropZone {
  const relX = (activeCenterX - overRect.left) / overRect.width;   // 0..1
  const relY = (activeCenterY - overRect.top) / overRect.height;   // 0..1
  const dx = relX - 0.5;
  const dy = relY - 0.5;
  if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25) return "center";
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "top" : "bottom");
}
```

This is tracked as component state (`dropZone: { paneId: string; zone: DropZone } | null`)
in `App.tsx`, updated on `onDragOver`/`onDragMove` and cleared on `onDragEnd`/`onDragCancel`.

### 2. Drop-zone overlay

A new atom, `PaneDropZone`, renders inside `SessionPane` only when that pane is
the current drop target (`dropZone.paneId === session.sessionId`). It draws a
translucent highlight rectangle sized to the active zone:

- `top`/`bottom`: full-width strip, 50% of the pane's height, anchored to that edge.
- `left`/`right`: full-height strip, 50% of the pane's width, anchored to that edge.
- `center`: the full pane, styled distinctly (e.g. a fill rather than an edge strip) to signal "swap" rather than "split".

This replaces the current `droppable.isOver && "ring-1 ring-amber/60"` treatment
on `SessionPane`.

### 3. Tree operations

`paneTree.ts` gains `dropLeaf(root, sourceId, targetId, zone)`, replacing the
`moveLeaf` call site:

- **`zone === "center"`** → swap: exchange the two leaves' `session` payloads
  in place. No structural change, no resize, no equalization.
- **`zone` is an edge, same axis as target's parent** (e.g. `left`/`right` when
  the parent split is `horizontal`) → remove the source leaf and re-insert it
  as an immediate sibling of the target (before the target for `top`/`left`,
  after for `bottom`/`right`), equalizing sizes. This reuses the existing
  same-parent reorder path.
- **`zone` is an edge, mismatched axis (or target has no parent — root case)**
  → wrap the target leaf in a new split node of the needed axis containing
  `[source, target]` or `[target, source]` per edge. This reuses the same
  wrapping shape `splitLeaf` already builds when adding a brand-new session,
  just with an existing leaf as the second child instead of a fresh one.

`moveLeaf` is removed once `dropLeaf` covers its same-axis behavior; no other
call sites reference it.

## Data flow

- `App.tsx`'s `handleDragEnd` calls `dropSession(workspaceId, activeId, active.id, over.id, dropZone.zone)` instead of today's `reorderSessions(...)`.
- The store action `reorderSessions` is replaced by `dropSession(workspaceId, sourceId, targetId, zone)`, calling `dropLeaf` and persisting via the existing `schedulePersist()` path — unchanged persistence mechanics.
- `SessionPane` gains an optional `dropZone: DropZone | null` prop, used only to render `PaneDropZone`; no other behavior changes.

## Error handling / edge cases

- Dragging a pane onto itself (`active.id === over.id`): no-op, existing guard.
- Drag released with no `over` target: no-op, existing guard (`if (!over) return`).
- Target is the tree root with only one sibling (2-pane workspace) and an
  edge drop: `findParentSplit` returns `null` for the root case — `dropLeaf`
  treats "no parent" the same as "mismatched axis," wrapping at the root.
- Fullscreen pane: dragging is already disabled while fullscreen (`attributes`/`listeners` omitted), unchanged — no drop zones shown either.
- Zone computation runs on every `dragMove`/`dragOver`; it's pure rect math, no debouncing needed.

## Testing

- `paneTree.test.ts`: unit tests for `dropLeaf` covering all 5 zones ×
  {same-axis parent, cross-axis parent, root-level target}, the center-swap
  case (asserts sessions swapped, tree shape unchanged), and self-drop no-op.
- `App.test.tsx` / drag-related tests: update to the new `dropSession` call
  signature; add a case per zone asserting the resulting tree shape.
- `PaneDropZone.test.tsx` (new): render test asserting the correct rect/position per `DropZone` value.
