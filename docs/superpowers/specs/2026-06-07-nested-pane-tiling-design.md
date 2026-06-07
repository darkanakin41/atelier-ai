# Nested / recursive pane tiling (split depth > 1)

**Issue:** project/atelier-ai#9
**Date:** 2026-06-07
**Status:** Design approved

## Problem

Phase 1.2.0 shipped multi-session workspaces, but caps split depth at 1: every
session in a workspace shares one horizontal/vertical direction, rendered as a
single flat flex row/column (`WorkspaceLayout { sessions, direction,
activeSessionId, sizes }`). The only herdr-inspired layout gap left is **nested
tiling** — a pane being split independently of its siblings, in the opposite
direction, yielding arbitrary tmux/Windows-Terminal-style tiled layouts.

## Goals (acceptance criteria)

- A pane can be split independently of its siblings (depth > 1).
- Layout renders as a recursive split tree.
- Focus / close / reorder still work at every depth.

## Non-goals

- **Restart persistence hardening** — tracked by #6. This change keeps the
  *existing* persist/rehydrate flow working (and migrates legacy layouts) but
  does not expand persistence guarantees.
- **WebGL context cap (>16 live panes).** Nested tiling makes large pane counts
  realistic, which the WebGL renderer-pool design flags as a real limit. Out of
  scope here; tracked by that design.
- **Per-split direction flip.** Removing the global H/V toggle means a 2-pane
  layout can no longer flip side-by-side ↔ stacked without close + re-split.
  Accepted as a follow-up; no flip control in this change.
- **Cross-branch *re-tile-by-insert* beyond the move described below**, drag-to-edge
  drop zones, multi-pane selection.

## Interaction model (Windows-Terminal-style)

- **Split** — each pane exposes **Split Right** and **Split Down** controls
  (hover/focus affordance on the pane). Each split creates a **new agent
  session** in the new pane. Splitting in the *same* direction as the pane's
  parent inserts a sibling into that parent; splitting in the *opposite*
  direction wraps the pane in a nested split.
- **Terminal panes** — still reachable: the existing terminal action
  (`Ctrl+Shift+S` / header button) splits the focused pane with a **terminal**
  session instead of an agent.
- **Close** — closing a leaf removes it; a split left with a single child
  **collapses** into that child. Remaining siblings renormalize proportionally
  (today's behavior, unchanged).
- **Focus** — a single active leaf (`activeSessionId`), unchanged semantics.
- **Reorder (drag, cross-branch)** — dragging leaf A onto leaf B moves A out of
  its branch (its old parent collapses if left with one child) and inserts A as
  a sibling immediately **after** B in B's parent split. **Both affected splits
  redistribute to equal sizes**: the source split's remaining panes become
  equal, and the destination split (B's siblings + A) becomes equal. This is the
  explicit "3 top + 4 bottom → drag one up → 3 bottom equal, 4 top equal"
  behavior.
- **Resize** — `ResizeHandle` between two children of a split adjusts those two,
  scoped to that split node (today's behavior, per node).

### Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+→` | Split focused pane **Right** (new agent session) |
| `Ctrl+Alt+↓` | Split focused pane **Down** (new agent session) |
| `Ctrl+Shift+T` | Split focused pane **Down** (new agent session) — alias of `Ctrl+Alt+↓` |
| `Ctrl+Shift+S` | Split focused pane with a **terminal** session |

The header **H/V toggle is removed** (`setDirection` deleted); direction now
lives per split node.

## Data model

`src/lib/workspaceTypes.ts`:

```ts
export type LeafNode = { id: string; type: "leaf"; session: Session };
export type SplitNode = {
  id: string;
  type: "split";
  direction: SplitDirection;
  children: PaneNode[]; // length >= 2
  sizes: number[];      // parallel to children, fractions summing to 1
};
export type PaneNode = LeafNode | SplitNode;

export type WorkspaceLayout = {
  root: PaneNode | null; // null = empty workspace (launcher state)
  activeSessionId: string;
};
```

`direction` and `sizes` move off `WorkspaceLayout` onto each `SplitNode`. A
single-pane workspace is a bare `LeafNode` root. `Session` is unchanged. Node
`id`s are generated (`crypto.randomUUID()`); leaves are also addressable by
`session.sessionId`.

**Why N-ary (≥2 children + `sizes`) over binary:** the current flat layout *is*
exactly one N-ary split node, so this is a direct generalization. It reuses
`paneSizes` verbatim per node, keeps "N in a row" as one node, and produces the
cleanest resize/collapse behavior.

## New module: `src/lib/paneTree.ts`

Pure functions over `PaneNode`, fully unit-tested. `paneSizes`
(`equalSizes`/`normalize`/`appendSize`/`removeSize`/`resizeAt`) is reused per
split node.

- `splitLeaf(root, targetSessionId, direction, newSession): PaneNode` — locate
  the target leaf; if its parent split matches `direction`, insert `newSession`
  as a sibling immediately after it (`appendSize`-style share); else wrap the
  target leaf in a new `SplitNode { direction, children: [target, newLeaf],
  sizes: equalSizes(2) }`. When the root itself is the target leaf, the new
  split becomes the root.
- `removeLeaf(root, sessionId): PaneNode | null` — remove the leaf and
  proportionally renormalize its parent's `sizes` (`removeSize`); if the parent
  is left with one child, collapse the parent into that child; recurse upward.
  Returns `null` when the last leaf is removed.
- `moveLeaf(root, sourceId, targetId): PaneNode` — remove `source` (with
  collapse), then insert it as a sibling immediately after `target` in
  `target`'s parent split. **Equalize sizes of both the source split (post
  removal) and the destination split.** No-op if `sourceId === targetId` or
  target is gone.
- `resizeChild(root, splitId, index, deltaFraction, minFraction): PaneNode` —
  apply `resizeAt` to that split's `sizes`.
- `collectLeaves(root): LeafNode[]` — in-order leaves (flat session access).
- `findLeaf(root, sessionId): LeafNode | undefined`.
- `replaceSession(root, sessionId, fn)` — immutable update of one leaf's session
  (status events, rename, reset epoch).

All operations return new trees (immutable), touching only nodes on the path to
the change.

## Store (`src/store/workspaces.ts`)

Every layout action operates on the tree:

| Action | New behavior |
| --- | --- |
| `splitPane(wsId, sessionId, direction, kind)` | **new** — `splitLeaf` on the given leaf; new session of `kind`; focus it. |
| `addSession(wsId)` | split the **active** leaf Down with an agent session (empty root → first leaf). |
| `addTerminalSession(wsId)` | split the active leaf Right with a terminal session. |
| `closeSession(wsId, id)` | `removeLeaf`; reassign `activeSessionId` to a remaining leaf (or "" / null root). |
| `reorderSessions(wsId, srcId, overId)` | `moveLeaf`. |
| `resizePane(wsId, splitId, index, deltaPx, containerPx)` | `resizeChild` (signature gains `splitId`). |
| `setDirection` | **removed.** |
| `applySessionEvent` / `renameSession` / `resetSession` | `replaceSession` / `findLeaf`. |
| `sessionCount` | derived from `collectLeaves(root).length`. |

`addSessionOfKind` helper is reworked to split the active leaf (or seed the root
when empty).

## Persistence

`src/lib/sessionRestore.ts`: `RestorableLayout` becomes tree-shaped — a
serializable mirror of `PaneNode` carrying only `{ kind, name }` per leaf and
`{ direction, sizes, children }` per split (no runtime ids/status).
`toBlueprint`/`rehydrate` recurse; `rehydrate` regenerates session + node ids.

**Legacy migration:** old flat blueprints (`{ sessions[], direction, sizes }`)
are detected (absence of a tree `root`) and converted to a single N-ary
`SplitNode` root (or a bare leaf for one session). Applied in the same place
`deriveLegacyBlueprints` runs today, so existing persisted layouts survive the
upgrade.

## Rendering

New recursive organism `src/components/organisms/PaneTreeView.tsx` (one component
per file):

- **Leaf** → renders `SessionPane` (props unchanged: command, active, fullscreen,
  handlers). `flexGrow` comes from the parent split's `sizes[index]`.
- **Split** → a flex row (`horizontal`) or column (`vertical`) of child
  `PaneTreeView`s, with a `ResizeHandle` between adjacent children that calls
  `resizePane(wsId, split.id, index, delta, containerPx)`. The split node owns a
  `ref` to measure its own container at drag time.
- Recurses to arbitrary depth.

`App.tsx`: the inline `layout.sessions.map(...)` block is replaced by
`<PaneTreeView root={layout.root} ... />` per workspace (kept inside the
visibility-toggled per-workspace wrapper for PTY survival). The header H/V toggle
button is removed; `Ctrl+Alt+Arrow` shortcuts are added to `handleShortcut`.
Fullscreen (`fullscreenSessionId`) still works by sessionId across the tree.

### Drag-and-drop

Switch from `@dnd-kit/sortable` (flat-list-only) to `@dnd-kit/core`
`useDraggable` + `useDroppable` on each **leaf**. `DndContext` stays at the
workspace root. `handleDragEnd(active, over)` → `reorderSessions(wsId,
active.id, over.id)` → `moveLeaf`. Drag feedback is the source pane's
`isDragging` dim plus the target's `droppable.isOver` ring (no separate drag
overlay). The container-measuring `sessionContainerRef` is replaced by per-split
refs inside `PaneTreeView`.

## Testing

- **`paneTree.test.ts`** (full branch coverage): split same-dir-insert vs
  opposite-dir-nest vs root-is-target; remove with proportional renormalize;
  remove that collapses a single-child split; remove last leaf → null; move
  across branches with equalize-both-splits; move no-ops; resize delegation;
  `collectLeaves`/`findLeaf`/`replaceSession`.
- **`sessionRestore.test.ts`**: tree blueprint round-trip; legacy flat blueprint
  migration → tree.
- **`workspaces` store tests**: `splitPane`, `addSession`/`addTerminalSession`
  seeding + splitting, `closeSession` collapse + active reassignment,
  `reorderSessions` → move, `resizePane` with `splitId`, removal of
  `setDirection`, `sessionCount` derivation.
- **`PaneTreeView.test.tsx`**: renders nested leaves/splits, resize handle wiring,
  split-control callbacks, drag move callback contract.

## Risks

- **dnd-kit rewrite** (sortable → draggable/droppable on a tree) is the highest-
  risk piece; covered by `PaneTreeView` interaction tests and the
  `moveLeaf` unit tests.
- **WebGL >16 contexts** (out of scope) becomes easier to hit; noted only.
- **Migration correctness** for users with persisted flat layouts; covered by
  `sessionRestore` migration tests.

## Out-of-scope follow-ups to file

- Per-split direction flip control (#9 follow-up).
- WebGL renderer pool / context cap interaction at high pane counts.
