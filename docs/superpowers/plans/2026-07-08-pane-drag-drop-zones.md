# Pane Drag-and-Drop Zones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a session pane be dropped on any edge of another pane (top/bottom/left/right) to split in that direction regardless of the target's current axis, or on its center to swap the two panes — with a live overlay showing exactly where the drop will land.

**Architecture:** A pure `computeDropZone` function turns dnd-kit's live `active`/`over` rects into one of 5 zones; `SessionPane` reads that reactively via `useDndContext()` (no prop drilling) to render a `PaneDropZone` overlay; a new `dropLeaf` tree operation in `paneTree.ts` (replacing `moveLeaf`) performs the same-axis reorder, cross-axis wrap, or center swap against the pane tree; `App.tsx`'s `handleDragEnd` computes the final zone from the drag-end event and calls the renamed store action `dropSession`.

**Tech Stack:** React 19, TypeScript, `@dnd-kit/core` 6.3.1, Zustand, Vitest + `@testing-library/react`.

## Global Constraints

- Default to writing no comments; only for non-obvious *why*.
- No error handling for scenarios that can't happen — trust internal call sites.
- Every new module needs unit tests; components with logic need render/interaction tests (per project `CLAUDE.md`).
- One React component per `.tsx` file (atoms/molecules/organisms placement per Atomic Design).
- Use the `@/*` path alias for desktop-app imports.
- DRY: reuse existing tree-mutation helpers (`replaceSession`, `equalSizes`, `findParentSplit`, `replaceSplit`, `removeLeafWith`) rather than duplicating logic.

---

### Task 1: Add the `DropZone` type

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`

**Interfaces:**
- Produces: `export type DropZone = "top" | "bottom" | "left" | "right" | "center";` — consumed by Tasks 2, 3, 4, 5, 6.

- [ ] **Step 1: Add the type**

Add to `apps/desktop/src/lib/workspaceTypes.ts` (after `SplitDirection`):

```ts
export type DropZone = "top" | "bottom" | "left" | "right" | "center";
```

- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: PASS (unused export causes no error in TS).

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts
git commit -m "feat: add DropZone type for pane drop targeting"
```

---

### Task 2: `computeDropZone` — geometry → zone

**Files:**
- Create: `apps/desktop/src/lib/dropZone.ts`
- Test: `apps/desktop/src/lib/dropZone.test.ts`

**Interfaces:**
- Consumes: `DropZone` from Task 1 (`@/lib/workspaceTypes`).
- Produces: `export function computeDropZone(overRect: RectLike, activeRect: RectLike): DropZone` and `export type RectLike = { left: number; top: number; width: number; height: number };` — consumed by Task 6 (`SessionPane`) and Task 7 (`App.tsx`).

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/src/lib/dropZone.test.ts`:

```ts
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- dropZone`
Expected: FAIL with "Cannot find module '@/lib/dropZone'" (or similar).

- [ ] **Step 3: Implement**

Create `apps/desktop/src/lib/dropZone.ts`:

```ts
import type { DropZone } from "@/lib/workspaceTypes";

export type RectLike = { left: number; top: number; width: number; height: number };

// Splits a hovered pane into a 5-way target: the outer ~25% margin on each
// side maps to that edge, the inner ~50% is "center" (swap).
export function computeDropZone(overRect: RectLike, activeRect: RectLike): DropZone {
  const activeCenterX = activeRect.left + activeRect.width / 2;
  const activeCenterY = activeRect.top + activeRect.height / 2;
  const relX = overRect.width === 0 ? 0.5 : (activeCenterX - overRect.left) / overRect.width;
  const relY = overRect.height === 0 ? 0.5 : (activeCenterY - overRect.top) / overRect.height;
  const dx = relX - 0.5;
  const dy = relY - 0.5;
  if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25) return "center";
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "top" : "bottom");
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- dropZone`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/dropZone.ts apps/desktop/src/lib/dropZone.test.ts
git commit -m "feat: add computeDropZone for 5-way pane drop targeting"
```

---

### Task 3: `dropLeaf` tree operation (replaces `moveLeaf`)

**Files:**
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Modify: `apps/desktop/src/lib/paneTree.test.ts`

**Interfaces:**
- Consumes: `DropZone` from Task 1; existing `PaneNode`, `LeafNode`, `SplitNode`, `Session`, `SplitDirection` from `@/lib/workspaceTypes`; existing `equalSizes` from `@/lib/paneSizes`; existing `findLeaf`, `replaceSession` in the same file.
- Produces: `export function dropLeaf(root: PaneNode, sourceId: string, targetId: string, zone: DropZone): PaneNode` — consumed by Task 4 (store).
- Removes: `moveLeaf` (no remaining call sites after Task 4).

- [ ] **Step 1: Write the failing tests**

Replace the `describe("moveLeaf", ...)` block in `apps/desktop/src/lib/paneTree.test.ts` with:

```ts
describe("dropLeaf", () => {
  it("no-ops when source === target or either is missing", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    expect(dropLeaf(root, "a", "a", "right")).toBe(root);
    expect(dropLeaf(root, "a", "zzz", "right")).toBe(root);
    expect(dropLeaf(root, "zzz", "b", "right")).toBe(root);
  });

  it("center zone swaps the two sessions in place, tree shape unchanged", () => {
    const root = split("horizontal", [leaf("a"), leaf("b"), leaf("c")]);
    const next = dropLeaf(root, "a", "c", "center") as SplitNode;
    expect(next.children.map((c) => (c as LeafNode).id)).toEqual(root.children.map((c) => c.id));
    expect((next.children[0] as LeafNode).session.sessionId).toBe("c");
    expect((next.children[2] as LeafNode).session.sessionId).toBe("a");
    expect((next.children[1] as LeafNode).session.sessionId).toBe("b");
  });

  it("same-parent, matching axis: 'right' reorders after target and equalizes", () => {
    const root = { ...split("horizontal", [leaf("a"), leaf("b"), leaf("c")]), sizes: [0.6, 0.2, 0.2] };
    const next = dropLeaf(root, "a", "c", "right") as SplitNode;
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["b", "c", "a"]);
    expect(next.sizes).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it("same-parent, matching axis: 'left' reorders before target", () => {
    const root = split("horizontal", [leaf("a"), leaf("b"), leaf("c")]);
    const next = dropLeaf(root, "c", "a", "left") as SplitNode;
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["c", "a", "b"]);
  });

  it("cross-branch, matching axis: inserts as a sibling of the target and equalizes both sides", () => {
    const top = split("horizontal", [leaf("a"), leaf("b"), leaf("c")]);
    const bottom = split("horizontal", [leaf("d"), leaf("e"), leaf("f"), leaf("g")]);
    const root = split("vertical", [top, bottom]);
    const next = dropLeaf(root, "g", "a", "left") as SplitNode;
    const newTop = next.children[0] as SplitNode;
    const newBottom = next.children[1] as SplitNode;
    expect(newTop.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["g", "a", "b", "c"]);
    expect(newTop.sizes).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(newBottom.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["d", "e", "f"]);
    expect(newBottom.sizes).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it("mismatched axis: wraps the target leaf in a new split (root-level, 2-pane case)", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    const next = dropLeaf(root, "a", "b", "top") as SplitNode;
    expect(next.type).toBe("split");
    expect(next.direction).toBe("vertical");
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "b"]);
    expect(next.sizes).toEqual([0.5, 0.5]);
  });

  it("mismatched axis: 'bottom' wraps target with source after it", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    const next = dropLeaf(root, "a", "b", "bottom") as SplitNode;
    expect(next.direction).toBe("vertical");
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["b", "a"]);
  });

  it("mismatched axis nested: wraps only the target leaf, sibling untouched", () => {
    const root = split("horizontal", [leaf("a"), leaf("b"), leaf("c")]);
    const next = dropLeaf(root, "a", "b", "top") as SplitNode;
    expect(next.direction).toBe("horizontal");
    const wrapped = next.children[0] as SplitNode;
    expect(wrapped.type).toBe("split");
    expect(wrapped.direction).toBe("vertical");
    expect(wrapped.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "b"]);
    expect((next.children[1] as LeafNode).session.sessionId).toBe("c");
  });

  it("collapses the source's old split when it drops to one child", () => {
    const top = split("horizontal", [leaf("a"), leaf("b")]);
    const bottom = split("horizontal", [leaf("c"), leaf("d")]);
    const root = split("vertical", [top, bottom]);
    const next = dropLeaf(root, "d", "a", "left") as SplitNode;
    const newTop = next.children[0] as SplitNode;
    expect(newTop.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["d", "a", "b"]);
    expect((next.children[1] as LeafNode).session.sessionId).toBe("c");
  });
});
```

Also remove `moveLeaf` from the top-of-file import list and add `dropLeaf`:

```ts
import { makeLeaf, collectLeaves, findLeaf, replaceSession, splitLeaf, removeLeaf, dropLeaf, resizeChild } from "@/lib/paneTree";
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: FAIL — `dropLeaf` is not exported yet.

- [ ] **Step 3: Implement `dropLeaf`, remove `moveLeaf`**

In `apps/desktop/src/lib/paneTree.ts`, add the import at the top:

```ts
import type { PaneNode, LeafNode, SplitNode, Session, SplitDirection, DropZone } from "@/lib/workspaceTypes";
```

Replace the entire `moveLeaf` function (and keep `removeForMove` — it's still used) with:

```ts
export function dropLeaf(root: PaneNode, sourceId: string, targetId: string, zone: DropZone): PaneNode {
  if (sourceId === targetId) return root;
  const sourceLeaf = findLeaf(root, sourceId);
  const targetLeaf = findLeaf(root, targetId);
  if (!sourceLeaf || !targetLeaf) return root;
  // Re-bind to LeafNode (not LeafNode | undefined): TS doesn't carry the guard
  // above's narrowing into the nested closures below (swap/wrapTarget).
  const source: LeafNode = sourceLeaf;
  const target: LeafNode = targetLeaf;

  if (zone === "center") {
    // A two-step replaceSession(sourceId) then replaceSession(targetId) is unsafe: after
    // the first call, the source leaf temporarily carries the target's sessionId, so the
    // second call (which replaces ALL leaves matching that id) matches both leaves and
    // clobbers the swap. Walk once, matching both ids against the ORIGINAL tree's ids.
    function swap(node: PaneNode): PaneNode {
      if (node.type === "leaf") {
        if (node.session.sessionId === sourceId) return { ...node, session: target.session };
        if (node.session.sessionId === targetId) return { ...node, session: source.session };
        return node;
      }
      let changed = false;
      const children = node.children.map((c) => {
        const next = swap(c);
        if (next !== c) changed = true;
        return next;
      });
      return changed ? { ...node, children } : node;
    }
    return swap(root);
  }

  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const before = zone === "top" || zone === "left";

  const sParent = findParentSplit(root, sourceId);
  const tParent = findParentSplit(root, targetId);

  // Same parent split, matching axis → reorder in place, equalize.
  if (sParent && tParent && sParent.id === tParent.id && tParent.direction === direction) {
    const without = sParent.children.filter(
      (c) => !(c.type === "leaf" && c.session.sessionId === sourceId),
    );
    const targetIdx = without.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === targetId,
    );
    without.splice(before ? targetIdx : targetIdx + 1, 0, source);
    const rebuilt: SplitNode = { ...sParent, children: without, sizes: equalSizes(without.length) };
    return replaceSplit(root, sParent.id, rebuilt);
  }

  // Cross-branch, matching axis → remove source, insert as a sibling of the target.
  if (tParent && tParent.direction === direction) {
    const afterRemove = removeForMove(root, sourceId);
    if (!afterRemove) return root;
    const destParent = findParentSplit(afterRemove, targetId);
    if (!destParent) return root;
    const children = [...destParent.children];
    const targetIdx = children.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === targetId,
    );
    children.splice(before ? targetIdx : targetIdx + 1, 0, source);
    const rebuilt: SplitNode = { ...destParent, children, sizes: equalSizes(children.length) };
    return replaceSplit(afterRemove, destParent.id, rebuilt);
  }

  // Mismatched axis (or target has no parent — root leaf) → wrap target in a new split.
  const afterRemove = removeForMove(root, sourceId);
  if (!afterRemove) return root;

  function wrapTarget(node: PaneNode): PaneNode {
    if (node.type === "leaf") {
      if (node.session.sessionId !== targetId) return node;
      return {
        id: crypto.randomUUID(),
        type: "split",
        direction,
        children: before ? [source, node] : [node, source],
        sizes: equalSizes(2),
      };
    }
    let changed = false;
    const children = node.children.map((c) => {
      const next = wrapTarget(c);
      if (next !== c) changed = true;
      return next;
    });
    return changed ? { ...node, children } : node;
  }
  return wrapTarget(afterRemove);
}
```

Remove the old `moveLeaf` function entirely (it sat where `dropLeaf` now lives, just above `removeForMove`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: PASS (all `dropLeaf` + existing `splitLeaf`/`removeLeaf`/`resizeChild` tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat: replace moveLeaf with zone-aware dropLeaf"
```

---

### Task 4: Store action `dropSession` (replaces `reorderSessions`)

**Files:**
- Modify: `apps/desktop/src/store/workspaces.ts`
- Modify: `apps/desktop/src/store/workspaces.test.ts`

**Interfaces:**
- Consumes: `dropLeaf` from Task 3 (`@/lib/paneTree`); `DropZone` from Task 1 (re-exported here for `App.tsx`/`SessionPane.tsx` to import via `@/store/workspaces`, matching the existing `Session`/`SplitDirection` re-export pattern).
- Produces: `dropSession: (workspaceId: string, sourceId: string, targetId: string, zone: DropZone) => void` on the workspaces store — consumed by Task 7 (`App.tsx`).
- Removes: `reorderSessions`.

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/store/workspaces.test.ts`, replace the `reorderSessions moves a leaf via moveLeaf` test (around line 686) with:

```ts
  it("dropSession moves a leaf via dropLeaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // a
    useWorkspaces.getState().addSession(id); // b (split of [a,b])
    const [a, b] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession(id, a, b, "right"); // move a after b
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([b, a]);
  });
```

Replace the `reorderSessions persists the new session order` test (around line 1016) with:

```ts
  it("dropSession persists the new session order", () => {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().renameSession("ws-1", leavesOf("ws-1")[0].session.sessionId, "first");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().renameSession("ws-1", leavesOf("ws-1")[1].session.sessionId, "second");
    const [first, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
    mockSet.mockClear();

    useWorkspaces.getState().dropSession("ws-1", first, second, "right");

    const root = lastSavedSessions()["ws-1"].root;
    expect(root.children.map((c: { name?: string }) => c.name)).toEqual(["second", "first"]);
  });
```

Replace the `describe("useWorkspaces.reorderSessions", ...)` block (around line 1119) with:

```ts
describe("useWorkspaces.dropSession", () => {
  function openedWithTwo() {
    const ws = makeWs({ id: "ws-1" });
    useWorkspaces.setState({ workspaces: [ws] } as Parameters<typeof useWorkspaces.setState>[0]);
    useWorkspaces.getState().open("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    useWorkspaces.getState().addSession("ws-1");
    return leavesOf("ws-1").map((l) => l.session.sessionId);
  }

  it("moves the active session to the over position", () => {
    const [first, second] = openedWithTwo();
    useWorkspaces.getState().dropSession("ws-1", first, second, "right");
    const ids = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(ids[0]).toBe(second);
    expect(ids[1]).toBe(first);
  });

  it("swaps sessions in place on a center drop", () => {
    const [first, second] = openedWithTwo();
    useWorkspaces.getState().dropSession("ws-1", first, second, "center");
    const ids = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(ids).toEqual([second, first]);
  });

  it("no-ops when activeId equals overId", () => {
    const [first] = openedWithTwo();
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ws-1", first, first, "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops when activeId is not found", () => {
    openedWithTwo();
    const [, second] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ws-1", "unknown-id", second, "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops when overId is not found", () => {
    openedWithTwo();
    const [first] = leavesOf("ws-1").map((l) => l.session.sessionId);
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ws-1", first, "unknown-id", "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });

  it("no-ops for unknown workspaceId", () => {
    openedWithTwo();
    const before = leavesOf("ws-1").map((l) => l.session.sessionId);
    useWorkspaces.getState().dropSession("ghost", before[0], before[1], "right");
    const after = leavesOf("ws-1").map((l) => l.session.sessionId);
    expect(after).toEqual(before);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- workspaces`
Expected: FAIL — `dropSession` is not a function.

- [ ] **Step 3: Implement**

In `apps/desktop/src/store/workspaces.ts`:

Update the import (line 12-13):

```ts
import type { Session, SplitDirection, WorkspaceLayout, PaneNode, DropZone } from "@/lib/workspaceTypes";
import { collectLeaves, makeLeaf, splitLeaf, removeLeaf, dropLeaf, resizeChild, replaceSession } from "@/lib/paneTree";
```

Update the re-export (line 25):

```ts
export type { Session, SplitDirection, WorkspaceLayout, DropZone };
```

Update the action type declaration (around line 117):

```ts
  dropSession: (workspaceId: string, sourceId: string, targetId: string, zone: DropZone) => void;
```

Replace the `reorderSessions` implementation (around line 687) with:

```ts
  dropSession: (workspaceId, sourceId, targetId, zone) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = dropLeaf(layout.root, sourceId, targetId, zone);
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat: replace reorderSessions with zone-aware dropSession"
```

---

### Task 5: `PaneDropZone` overlay atom

**Files:**
- Create: `apps/desktop/src/components/atoms/PaneDropZone.tsx`
- Test: `apps/desktop/src/components/atoms/PaneDropZone.test.tsx`

**Interfaces:**
- Consumes: `DropZone` from Task 1 (`@/lib/workspaceTypes`); `cn` from `@/lib/utils`.
- Produces: `export function PaneDropZone({ zone }: { zone: DropZone }): JSX.Element` — consumed by Task 6 (`SessionPane`).

- [ ] **Step 1: Write the failing tests**

Create `apps/desktop/src/components/atoms/PaneDropZone.test.tsx`:

```tsx
import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { PaneDropZone } from "./PaneDropZone";

describe("PaneDropZone", () => {
  it("renders a top strip anchored to the top edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="top" />);
    const el = getByTestId("pane-drop-zone");
    expect(el.className).toMatch(/top-0/);
    expect(el.className).toMatch(/h-1\/2/);
  });

  it("renders a bottom strip anchored to the bottom edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="bottom" />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/bottom-0/);
  });

  it("renders a left strip anchored to the left edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="left" />);
    const el = getByTestId("pane-drop-zone");
    expect(el.className).toMatch(/left-0/);
    expect(el.className).toMatch(/w-1\/2/);
  });

  it("renders a right strip anchored to the right edge", () => {
    const { getByTestId } = render(<PaneDropZone zone="right" />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/right-0/);
  });

  it("renders a full-pane fill for center (swap)", () => {
    const { getByTestId } = render(<PaneDropZone zone="center" />);
    const el = getByTestId("pane-drop-zone");
    expect(el.className).toMatch(/inset-0/);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- PaneDropZone`
Expected: FAIL — cannot find module `./PaneDropZone`.

- [ ] **Step 3: Implement**

Create `apps/desktop/src/components/atoms/PaneDropZone.tsx`:

```tsx
import type { DropZone } from "@/lib/workspaceTypes";
import { cn } from "@/lib/utils";

type Props = {
  zone: DropZone;
};

const EDGE_CLASS: Record<Exclude<DropZone, "center">, string> = {
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
};

// Renders inside the currently-hovered SessionPane during a drag, previewing
// exactly where the dragged pane will land: an edge strip for a split, or a
// full-pane fill for a center (swap) drop.
export function PaneDropZone({ zone }: Props) {
  if (zone === "center") {
    return (
      <div
        data-testid="pane-drop-zone"
        className="pointer-events-none absolute inset-0 z-20"
        style={{
          background: "color-mix(in srgb, var(--sky) 18%, transparent)",
          boxShadow: "inset 0 0 0 1px var(--sky)",
        }}
      />
    );
  }
  return (
    <div
      data-testid="pane-drop-zone"
      className={cn("pointer-events-none absolute z-20", EDGE_CLASS[zone])}
      style={{
        background: "color-mix(in srgb, var(--amber) 22%, transparent)",
        boxShadow: "inset 0 0 0 1px var(--amber)",
      }}
    />
  );
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- PaneDropZone`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/atoms/PaneDropZone.tsx apps/desktop/src/components/atoms/PaneDropZone.test.tsx
git commit -m "feat: add PaneDropZone overlay atom"
```

---

### Task 6: Wire the overlay into `SessionPane`

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Modify: `apps/desktop/src/components/SessionPane.test.tsx`

**Interfaces:**
- Consumes: `useDndContext` from `@dnd-kit/core`; `computeDropZone` from Task 2 (`@/lib/dropZone`); `PaneDropZone` from Task 5; `DropZone` from Task 1.
- Produces: `SessionPane` renders `<PaneDropZone zone={...} />` when it is the live drop target. No prop-surface change (zone is derived internally via `useDndContext()`, not passed in).

- [ ] **Step 1: Write the failing tests**

In `apps/desktop/src/components/SessionPane.test.tsx`, update the `@dnd-kit/core` mock to include `useDndContext`, and add a new describe block. Replace the existing mock (lines 6-18) with:

```ts
import { vi } from "vitest";

const mockDndContext = vi.hoisted(() => ({
  active: null as null | { id: string; rect: { current: { translated: { left: number; top: number; width: number; height: number } | null } } },
  over: null as null | { id: string; rect: { left: number; top: number; width: number; height: number } },
}));

vi.mock("@dnd-kit/core", () => ({
  useDraggable: () => ({
    attributes: { "data-dnd-attributes": "" },
    listeners: { "data-dnd-listeners": "" },
    setNodeRef: vi.fn(),
    transform: null,
    isDragging: false,
  }),
  useDroppable: () => ({
    setNodeRef: vi.fn(),
    isOver: false,
  }),
  useDndContext: () => mockDndContext,
}));
```

(Remove the separate `vi.mock("@dnd-kit/core", ...)` block that previously existed — this replaces it entirely. Keep the existing `vi.mock("@dnd-kit/utilities", ...)` line as-is.)

Add a new describe block at the end of the file:

```tsx
describe("SessionPane drop-zone overlay", () => {
  afterEach(() => {
    mockDndContext.active = null;
    mockDndContext.over = null;
  });

  it("shows no overlay when nothing is being dragged", () => {
    const { queryByTestId } = render(<SessionPane {...baseProps} session={makeSession()} />);
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("shows no overlay when this pane is the one being dragged, not the target", () => {
    mockDndContext.active = { id: "s1", rect: { current: { translated: { left: 0, top: 0, width: 10, height: 10 } } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { queryByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(queryByTestId("pane-drop-zone")).not.toBeInTheDocument();
  });

  it("shows an edge overlay when another pane is dragged over this one near an edge", () => {
    mockDndContext.active = { id: "other", rect: { current: { translated: { left: 0, top: 40, width: 10, height: 10 } } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { getByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/left-0/);
  });

  it("shows a center overlay when the dragged pane hovers the middle", () => {
    mockDndContext.active = { id: "other", rect: { current: { translated: { left: 45, top: 45, width: 10, height: 10 } } } };
    mockDndContext.over = { id: "s1", rect: { left: 0, top: 0, width: 100, height: 100 } };
    const { getByTestId } = render(<SessionPane {...baseProps} session={makeSession({ sessionId: "s1" })} />);
    expect(getByTestId("pane-drop-zone").className).toMatch(/inset-0/);
  });
});
```

Ensure `afterEach` is imported: update the top import to `import { describe, it, expect, vi, afterEach } from "vitest";`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @atelier/desktop test -- SessionPane`
Expected: FAIL — no `pane-drop-zone` rendered yet (and possibly a `useDndContext is not a function` error from the real `@dnd-kit/core` module if the component doesn't call it yet — expected to fail either way).

- [ ] **Step 3: Implement**

In `apps/desktop/src/components/SessionPane.tsx`:

Update the dnd-kit import (line 1):

```ts
import { useDraggable, useDroppable, useDndContext } from "@dnd-kit/core";
```

Add imports near the other `@/lib`/`@/components` imports:

```ts
import { computeDropZone } from "@/lib/dropZone";
import { PaneDropZone } from "@/components/atoms/PaneDropZone";
```

After the existing `draggable`/`droppable`/`setNodeRef` block (around line 75-81), add:

```ts
  const { active, over } = useDndContext();
  const isDropTarget = !!over && over.id === session.sessionId && active?.id !== session.sessionId;
  const translated = active?.rect.current.translated;
  const dropZone = isDropTarget && translated ? computeDropZone(over.rect, translated) : null;
```

Remove the `droppable.isOver && "ring-1 ring-amber/60"` line from the `cn(...)` call (around line 133) — the overlay replaces this cue entirely.

Render the overlay right after the "Active top-glow line" block (around line 142, before the header `<div>`):

```tsx
      {dropZone && <PaneDropZone zone={dropZone} />}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @atelier/desktop test -- SessionPane`
Expected: PASS (all existing tests + 4 new drop-zone tests).

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat: render live drop-zone overlay on the hovered pane"
```

---

### Task 7: Wire `dropSession` into `App.tsx`'s drag end + update docs

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/App.test.tsx`
- Modify: `docs/architecture.md`

**Interfaces:**
- Consumes: `computeDropZone` from Task 2 (`@/lib/dropZone`); `dropSession` from the store (Task 4).

- [ ] **Step 1: Update the test mock and assertions**

In `apps/desktop/src/App.test.tsx`, rename the mocked store action (around line 49):

```ts
  dropSession: vi.fn(),
```

Search the rest of `App.test.tsx` for any assertion referencing `reorderSessions` (e.g. `mockStore.reorderSessions`) and rename to `mockStore.dropSession` — there are none beyond the mock declaration as of this writing, but verify with:

Run: `grep -rn "reorderSessions" apps/desktop/src/App.test.tsx`
Expected: no matches after the rename (only the mock declaration existed).

- [ ] **Step 2: Run the test suite to confirm the rename didn't break anything**

Run: `pnpm --filter @atelier/desktop test -- App.test`
Expected: PASS (no behavioral test exercised `handleDragEnd` directly before this change either).

- [ ] **Step 3: Implement the `App.tsx` changes**

Update the store selector (around line 54):

```ts
  const dropSession = useWorkspaces((s) => s.dropSession);
```

Add the import for `computeDropZone` near the other `@/lib` imports (around line 21):

```ts
import { computeDropZone } from "@/lib/dropZone";
```

Replace `handleDragEnd` (around line 302-306):

```ts
  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || !activeId) return;
    const translated = active.rect.current.translated;
    if (!translated) return;
    const zone = computeDropZone(over.rect, translated);
    dropSession(activeId, String(active.id), String(over.id), zone);
  }
```

- [ ] **Step 4: Run the full desktop test suite**

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS (all suites, including `App.test.tsx`, `SessionPane.test.tsx`, `paneTree.test.ts`, `workspaces.test.ts`, `dropZone.test.ts`, `PaneDropZone.test.tsx`).

- [ ] **Step 5: Typecheck the whole workspace**

Run: `pnpm -r typecheck`
Expected: PASS.

- [ ] **Step 6: Update the architecture doc**

In `docs/architecture.md`, update the `SessionPane.tsx` row (around line 57) from:

```
| `components/SessionPane.tsx` | Single pane: slim header (split right/down, fullscreen toggle, reset-with-confirm, export, close) + `Terminal`. A draggable + droppable leaf via `@dnd-kit/core` (drop a pane on another to re-tile). |
```

to:

```
| `components/SessionPane.tsx` | Single pane: slim header (split right/down, fullscreen toggle, reset-with-confirm, export, close) + `Terminal`. A draggable + droppable leaf via `@dnd-kit/core`: dropping on another pane's edge (top/bottom/left/right) splits in that direction regardless of the target's current axis, dropping on its center swaps the two panes, and a live `PaneDropZone` overlay previews the landing zone (`lib/dropZone.ts` computes the zone, `lib/paneTree.ts`'s `dropLeaf` performs the tree mutation). |
```

- [ ] **Step 7: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/App.test.tsx docs/architecture.md
git commit -m "feat: wire zone-aware drop into App drag-end handling"
```

---

## Manual verification (after all tasks)

- [ ] **Run the desktop app and drag a pane onto another's edge/center**

Run: `pnpm tauri:dev` (from `apps/desktop/`)

1. Open a workspace with 2+ panes side by side (horizontal split).
2. Grab a pane's drag handle (the grip icon in its header) and hover it over another pane.
3. Confirm: hovering the top/bottom edge shows an amber strip overlay covering that half; hovering the center shows a sky-tinted full-pane overlay; releasing on an edge creates/extends a split in that direction; releasing on center swaps the two panes' contents.
4. Confirm a horizontal-row pane can now be dropped *below* another pane (the original bug) — verify a vertical split is created.
