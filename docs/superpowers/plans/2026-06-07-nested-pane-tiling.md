# Nested Pane Tiling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the flat single-direction pane layout with a recursive N-ary split tree so panes can be split independently of their siblings (Windows-Terminal-style), with focus / close / drag-reorder / resize working at every depth.

**Architecture:** A workspace layout becomes `{ root: PaneNode | null, activeSessionId }` where `PaneNode` is either a `LeafNode` (one session) or a `SplitNode` (a direction + ordered children + parallel `sizes`). All tree mutations live in a pure, fully-tested `src/lib/paneTree.ts` module that reuses the existing `paneSizes` helpers per split node. A recursive `PaneTreeView` organism renders the tree; the store delegates every layout action to `paneTree`; persistence serializes the tree and migrates legacy flat blueprints.

**Tech Stack:** React 19 + TypeScript, Zustand, `@dnd-kit/core` (replacing `@dnd-kit/sortable` for tree drag), Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-06-07-nested-pane-tiling-design.md` (issue project/atelier-ai#9)

---

## File Structure

| File | Change | Responsibility |
| --- | --- | --- |
| `apps/desktop/src/lib/workspaceTypes.ts` | modify | `PaneNode`/`LeafNode`/`SplitNode` types; tree-shaped `WorkspaceLayout` |
| `apps/desktop/src/lib/paneTree.ts` | create | Pure tree ops: split, remove+collapse, move, resize, traversal |
| `apps/desktop/src/lib/paneTree.test.ts` | create | Full branch coverage of `paneTree` |
| `apps/desktop/src/lib/sessionRestore.ts` | modify | Tree-shaped `RestorableLayout`; blueprint round-trip; legacy migration |
| `apps/desktop/src/lib/sessionRestore.test.ts` | modify | Round-trip + legacy-migration tests |
| `apps/desktop/src/store/workspaces.ts` | modify | Delegate every layout action to `paneTree`; remove `setDirection`; add `splitPane` |
| `apps/desktop/src/store/workspaces.test.ts` | modify | Store action tests against the tree |
| `apps/desktop/src/components/organisms/PaneTreeView.tsx` | create | Recursive renderer (leaf → `SessionPane`, split → flex + `ResizeHandle`) |
| `apps/desktop/src/components/organisms/PaneTreeView.test.tsx` | create | Render + interaction tests |
| `apps/desktop/src/components/SessionPane.tsx` | modify | `useSortable` → `useDraggable`+`useDroppable`; Split Right/Down buttons |
| `apps/desktop/src/App.tsx` | modify | Use `PaneTreeView`; DnD switch; remove H/V toggle; `Ctrl+Alt+Arrow` shortcuts |
| `docs/architecture.md`, `docs/phases/1.2.0.md` | modify | Document the tree model + lift the depth-1 limitation note |

**Note on green/red windows:** Tasks 1–7 keep the whole repo compiling and all tests green (the new types are additive; `paneTree`/`sessionRestore` are self-contained). Task 8 flips `WorkspaceLayout` to the tree shape — after Task 8, **`App.tsx` has type errors until Task 11**. Between Tasks 8–11 verify with the specific unit-test files named in each task (those stay green); run the full `pnpm -r typecheck` only at Task 11.

---

## Task 1: Pane node types

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`

This task is additive — it adds the node types but does **not** yet change `WorkspaceLayout` (that happens in Task 8), so the codebase keeps compiling.

- [ ] **Step 1: Add the node types**

Add to `apps/desktop/src/lib/workspaceTypes.ts`, below the existing `SplitDirection` type and above `WorkspaceLayout`:

```ts
export type LeafNode = {
  id: string;
  type: "leaf";
  session: Session;
};

export type SplitNode = {
  id: string;
  type: "split";
  direction: SplitDirection;
  // children.length >= 2; sizes is parallel to children and sums to 1.
  children: PaneNode[];
  sizes: number[];
};

export type PaneNode = LeafNode | SplitNode;
```

- [ ] **Step 2: Verify it compiles**

Run: `pnpm --filter @atelier/desktop typecheck`
Expected: PASS (no consumers yet).

- [ ] **Step 3: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts
git commit -m "feat: add PaneNode tree types (#9)"
```

---

## Task 2: paneTree traversal helpers

**Files:**
- Create: `apps/desktop/src/lib/paneTree.ts`
- Test: `apps/desktop/src/lib/paneTree.test.ts`

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/lib/paneTree.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import type { LeafNode, SplitNode, Session } from "@/lib/workspaceTypes";
import { makeLeaf, collectLeaves, findLeaf, replaceSession } from "@/lib/paneTree";

function session(id: string, kind: Session["kind"] = "agent"): Session {
  return { sessionId: id, kind, status: "working" };
}

const leaf = (id: string): LeafNode => ({ id: `n-${id}`, type: "leaf", session: session(id) });

const split = (direction: "horizontal" | "vertical", children: (LeafNode | SplitNode)[]): SplitNode => ({
  id: `s-${children.map((c) => c.id).join("_")}`,
  type: "split",
  direction,
  children,
  sizes: children.map(() => 1 / children.length),
});

describe("paneTree traversal", () => {
  it("makeLeaf wraps a session with a fresh id", () => {
    const s = session("x");
    const l = makeLeaf(s);
    expect(l.type).toBe("leaf");
    expect(l.session).toBe(s);
    expect(l.id).toBeTruthy();
  });

  it("collectLeaves returns in-order leaves, null → []", () => {
    expect(collectLeaves(null)).toEqual([]);
    const tree = split("horizontal", [leaf("a"), split("vertical", [leaf("b"), leaf("c")])]);
    expect(collectLeaves(tree).map((l) => l.session.sessionId)).toEqual(["a", "b", "c"]);
  });

  it("findLeaf locates by sessionId", () => {
    const tree = split("horizontal", [leaf("a"), leaf("b")]);
    expect(findLeaf(tree, "b")?.session.sessionId).toBe("b");
    expect(findLeaf(tree, "zzz")).toBeUndefined();
  });

  it("replaceSession immutably updates one leaf", () => {
    const tree = split("horizontal", [leaf("a"), leaf("b")]);
    const next = replaceSession(tree, "a", (s) => ({ ...s, name: "renamed" }));
    expect(findLeaf(next, "a")?.session.name).toBe("renamed");
    expect(findLeaf(next, "b")?.session.name).toBeUndefined();
    expect(next).not.toBe(tree);
    expect(findLeaf(tree, "a")?.session.name).toBeUndefined(); // original untouched
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: FAIL — `paneTree.ts` does not exist.

- [ ] **Step 3: Implement the traversal helpers**

Create `apps/desktop/src/lib/paneTree.ts`:

```ts
import type { PaneNode, LeafNode, Session } from "@/lib/workspaceTypes";

export function makeLeaf(session: Session): LeafNode {
  return { id: crypto.randomUUID(), type: "leaf", session };
}

export function collectLeaves(node: PaneNode | null): LeafNode[] {
  if (!node) return [];
  if (node.type === "leaf") return [node];
  return node.children.flatMap(collectLeaves);
}

export function findLeaf(node: PaneNode | null, sessionId: string): LeafNode | undefined {
  return collectLeaves(node).find((l) => l.session.sessionId === sessionId);
}

export function replaceSession(
  node: PaneNode,
  sessionId: string,
  fn: (s: Session) => Session,
): PaneNode {
  if (node.type === "leaf") {
    return node.session.sessionId === sessionId ? { ...node, session: fn(node.session) } : node;
  }
  let changed = false;
  const children = node.children.map((c) => {
    const next = replaceSession(c, sessionId, fn);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat: paneTree traversal helpers (#9)"
```

---

## Task 3: splitLeaf

Splitting a leaf: if the leaf's parent split already runs in the requested `direction`, insert the new pane as a sibling right after it (halving the split pane's space). Otherwise wrap the leaf in a new 2-child split of the requested direction (equal halves). When the root itself is the target leaf, the new split becomes the root.

**Files:**
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Test: `apps/desktop/src/lib/paneTree.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/paneTree.test.ts` (add `splitLeaf` and `session` import usage):

```ts
import { splitLeaf } from "@/lib/paneTree";

describe("splitLeaf", () => {
  it("wraps a root leaf in a new split (opposite/new direction)", () => {
    const root = leaf("a");
    const next = splitLeaf(root, "a", "horizontal", session("b"));
    expect(next.type).toBe("split");
    const split = next as SplitNode;
    expect(split.direction).toBe("horizontal");
    expect(split.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "b"]);
    expect(split.sizes).toEqual([0.5, 0.5]);
  });

  it("inserts a sibling when the parent split matches the direction", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]); // sizes [0.5, 0.5]
    const next = splitLeaf(root, "a", "horizontal", session("c")) as SplitNode;
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "c", "b"]);
    // 'a' was 0.5 → halved to 0.25 for a and c; b untouched at 0.5
    expect(next.sizes).toEqual([0.25, 0.25, 0.5]);
  });

  it("nests when the requested direction differs from the parent split", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    const next = splitLeaf(root, "a", "vertical", session("c")) as SplitNode;
    expect(next.direction).toBe("horizontal");
    const first = next.children[0] as SplitNode;
    expect(first.type).toBe("split");
    expect(first.direction).toBe("vertical");
    expect(first.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "c"]);
    expect((next.children[1] as LeafNode).session.sessionId).toBe("b");
  });

  it("returns the tree unchanged when the target is missing", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    expect(splitLeaf(root, "zzz", "horizontal", session("c"))).toBe(root);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: FAIL — `splitLeaf` is not exported.

- [ ] **Step 3: Implement splitLeaf**

Add to `apps/desktop/src/lib/paneTree.ts` (and extend the imports at the top):

```ts
import type { PaneNode, LeafNode, SplitNode, Session, SplitDirection } from "@/lib/workspaceTypes";
import { equalSizes } from "@/lib/paneSizes";
```

```ts
// Split sizes[idx] into two equal halves at idx and idx+1; other panes untouched.
function halveSizeAt(sizes: number[], idx: number): number[] {
  const half = sizes[idx] / 2;
  const next = [...sizes];
  next[idx] = half;
  next.splice(idx + 1, 0, half);
  return next;
}

export function splitLeaf(
  root: PaneNode,
  targetSessionId: string,
  direction: SplitDirection,
  newSession: Session,
): PaneNode {
  const newLeaf = makeLeaf(newSession);

  function recurse(node: PaneNode): PaneNode {
    if (node.type === "leaf") {
      if (node.session.sessionId !== targetSessionId) return node;
      return {
        id: crypto.randomUUID(),
        type: "split",
        direction,
        children: [node, newLeaf],
        sizes: equalSizes(2),
      };
    }
    const idx = node.children.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === targetSessionId,
    );
    if (idx !== -1 && node.direction === direction) {
      const children = [...node.children];
      children.splice(idx + 1, 0, newLeaf);
      return { ...node, children, sizes: halveSizeAt(node.sizes, idx) };
    }
    let changed = false;
    const children = node.children.map((c) => {
      const next = recurse(c);
      if (next !== c) changed = true;
      return next;
    });
    return changed ? { ...node, children } : node;
  }

  return recurse(root);
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat: paneTree splitLeaf (#9)"
```

---

## Task 4: removeLeaf (with collapse)

Removing a leaf renormalizes its parent split proportionally (`removeSize`); a split left with a single child collapses into that child. Removing the last remaining leaf returns `null`.

**Files:**
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Test: `apps/desktop/src/lib/paneTree.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/paneTree.test.ts`:

```ts
import { removeLeaf } from "@/lib/paneTree";

describe("removeLeaf", () => {
  it("removes a sibling and renormalizes proportionally", () => {
    const root = { ...split("horizontal", [leaf("a"), leaf("b"), leaf("c")]), sizes: [0.5, 0.25, 0.25] };
    const next = removeLeaf(root, "a") as SplitNode;
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["b", "c"]);
    expect(next.sizes).toEqual([0.5, 0.5]); // 0.25/0.5 each
  });

  it("collapses a split left with one child", () => {
    const inner = split("vertical", [leaf("b"), leaf("c")]);
    const root = split("horizontal", [leaf("a"), inner]);
    const next = removeLeaf(root, "c") as SplitNode;
    // inner collapses to leaf 'b'; root stays a horizontal split of [a, b]
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "b"]);
  });

  it("returns null when the last leaf is removed", () => {
    expect(removeLeaf(leaf("a"), "a")).toBeNull();
  });

  it("returns the tree unchanged when the target is missing", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    expect(removeLeaf(root, "zzz")).toBe(root);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: FAIL — `removeLeaf` not exported.

- [ ] **Step 3: Implement removeLeaf**

Add `removeSize` to the `paneSizes` import and append to `apps/desktop/src/lib/paneTree.ts`:

```ts
import { equalSizes, removeSize } from "@/lib/paneSizes";
```

```ts
export function removeLeaf(root: PaneNode, sessionId: string): PaneNode | null {
  function recurse(node: PaneNode): PaneNode | null {
    if (node.type === "leaf") {
      return node.session.sessionId === sessionId ? null : node;
    }
    const idx = node.children.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === sessionId,
    );
    if (idx !== -1) {
      const children = node.children.filter((_, i) => i !== idx);
      if (children.length === 1) return children[0];
      return { ...node, children, sizes: removeSize(node.sizes, idx) };
    }
    let changed = false;
    const children: PaneNode[] = [];
    for (const c of node.children) {
      const next = recurse(c);
      if (next !== c) changed = true;
      if (next !== null) children.push(next);
    }
    if (!changed) return node;
    if (children.length === 1) return children[0];
    return { ...node, children };
  }
  return recurse(root);
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat: paneTree removeLeaf with collapse (#9)"
```

---

## Task 5: moveLeaf (cross-branch reorder, equalizing both splits)

Dragging leaf A onto leaf B. If A and B share the same parent split, reorder A to sit right after B within that split. Otherwise remove A from its branch (collapsing if needed) and insert it right after B in B's parent split. In every case **both affected splits are reset to equal sizes**.

**Files:**
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Test: `apps/desktop/src/lib/paneTree.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/paneTree.test.ts`:

```ts
import { moveLeaf } from "@/lib/paneTree";

describe("moveLeaf", () => {
  it("no-ops when source === target or either is missing", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    expect(moveLeaf(root, "a", "a")).toBe(root);
    expect(moveLeaf(root, "a", "zzz")).toBe(root);
    expect(moveLeaf(root, "zzz", "b")).toBe(root);
  });

  it("reorders within the same parent and equalizes", () => {
    const root = { ...split("horizontal", [leaf("a"), leaf("b"), leaf("c")]), sizes: [0.6, 0.2, 0.2] };
    const next = moveLeaf(root, "a", "c") as SplitNode; // move a to after c
    expect(next.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["b", "c", "a"]);
    expect(next.sizes).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it("moves across branches: source split equalizes, dest split equalizes", () => {
    // top split [a,b,c]; bottom split [d,e,f,g]; root stacks them vertically
    const top = split("horizontal", [leaf("a"), leaf("b"), leaf("c")]);
    const bottom = split("horizontal", [leaf("d"), leaf("e"), leaf("f"), leaf("g")]);
    const root = split("vertical", [top, bottom]);
    const next = moveLeaf(root, "g", "a") as SplitNode; // drag g up next to a
    const newTop = next.children[0] as SplitNode;
    const newBottom = next.children[1] as SplitNode;
    expect(newTop.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "g", "b", "c"]);
    expect(newTop.sizes).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(newBottom.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["d", "e", "f"]);
    expect(newBottom.sizes).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });

  it("collapses the source split when it drops to one child", () => {
    const top = split("horizontal", [leaf("a"), leaf("b")]);
    const bottom = split("horizontal", [leaf("c"), leaf("d")]);
    const root = split("vertical", [top, bottom]);
    const next = moveLeaf(root, "d", "a") as SplitNode; // bottom loses d → [c]; collapses to leaf c
    const newTop = next.children[0] as SplitNode;
    expect(newTop.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "d", "b"]);
    expect((next.children[1] as LeafNode).session.sessionId).toBe("c");
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: FAIL — `moveLeaf` not exported.

- [ ] **Step 3: Implement moveLeaf and its helpers**

Add `equalSizes` is already imported. Append to `apps/desktop/src/lib/paneTree.ts`:

```ts
function findParentSplit(node: PaneNode, sessionId: string): SplitNode | null {
  if (node.type === "leaf") return null;
  if (node.children.some((c) => c.type === "leaf" && c.session.sessionId === sessionId)) {
    return node;
  }
  for (const c of node.children) {
    if (c.type === "split") {
      const found = findParentSplit(c, sessionId);
      if (found) return found;
    }
  }
  return null;
}

// Rebuild the tree, replacing the split identified by `splitId` with `replacement`.
function replaceSplit(node: PaneNode, splitId: string, replacement: PaneNode): PaneNode {
  if (node.type === "leaf") return node;
  if (node.id === splitId) return replacement;
  let changed = false;
  const children = node.children.map((c) => {
    const next = replaceSplit(c, splitId, replacement);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

export function moveLeaf(root: PaneNode, sourceId: string, targetId: string): PaneNode {
  if (sourceId === targetId) return root;
  const sourceLeaf = findLeaf(root, sourceId);
  const targetLeaf = findLeaf(root, targetId);
  if (!sourceLeaf || !targetLeaf) return root;

  const sParent = findParentSplit(root, sourceId);
  const tParent = findParentSplit(root, targetId);

  // Same parent split → reorder children, equalize.
  if (sParent && tParent && sParent.id === tParent.id) {
    const without = sParent.children.filter(
      (c) => !(c.type === "leaf" && c.session.sessionId === sourceId),
    );
    const targetIdx = without.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === targetId,
    );
    without.splice(targetIdx + 1, 0, sourceLeaf);
    const rebuilt: SplitNode = { ...sParent, children: without, sizes: equalSizes(without.length) };
    return replaceSplit(root, sParent.id, rebuilt);
  }

  // Different branches → remove source (equalizing its split), then insert after target (equalizing).
  const afterRemove = removeForMove(root, sourceId);
  if (!afterRemove) return root;
  const destParent = findParentSplit(afterRemove, targetId);
  if (!destParent) return root;
  const children = [...destParent.children];
  const targetIdx = children.findIndex(
    (c) => c.type === "leaf" && c.session.sessionId === targetId,
  );
  children.splice(targetIdx + 1, 0, sourceLeaf);
  const rebuilt: SplitNode = { ...destParent, children, sizes: equalSizes(children.length) };
  return replaceSplit(afterRemove, destParent.id, rebuilt);
}

// Like removeLeaf, but equalizes the parent split's sizes instead of renormalizing
// proportionally — used by moveLeaf so the source row redistributes evenly.
function removeForMove(root: PaneNode, sessionId: string): PaneNode | null {
  function recurse(node: PaneNode): PaneNode | null {
    if (node.type === "leaf") return node.session.sessionId === sessionId ? null : node;
    const idx = node.children.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === sessionId,
    );
    if (idx !== -1) {
      const children = node.children.filter((_, i) => i !== idx);
      if (children.length === 1) return children[0];
      return { ...node, children, sizes: equalSizes(children.length) };
    }
    let changed = false;
    const children: PaneNode[] = [];
    for (const c of node.children) {
      const next = recurse(c);
      if (next !== c) changed = true;
      if (next !== null) children.push(next);
    }
    if (!changed) return node;
    if (children.length === 1) return children[0];
    return { ...node, children };
  }
  return recurse(root);
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat: paneTree moveLeaf with equalize (#9)"
```

---

## Task 6: resizeChild

Resizing a divider adjusts two adjacent children of one split node, delegating to `paneSizes.resizeAt`.

**Files:**
- Modify: `apps/desktop/src/lib/paneTree.ts`
- Test: `apps/desktop/src/lib/paneTree.test.ts`

- [ ] **Step 1: Write the failing test**

Append to `apps/desktop/src/lib/paneTree.test.ts`:

```ts
import { resizeChild } from "@/lib/paneTree";

describe("resizeChild", () => {
  it("resizes the two children around a divider in the named split", () => {
    const inner = { ...split("vertical", [leaf("b"), leaf("c")]), sizes: [0.5, 0.5] };
    const root = split("horizontal", [leaf("a"), inner]);
    const next = resizeChild(root, inner.id, 0, 0.2, 0.05) as SplitNode;
    const newInner = next.children[1] as SplitNode;
    expect(newInner.sizes[0]).toBeCloseTo(0.7);
    expect(newInner.sizes[1]).toBeCloseTo(0.3);
    // sibling 'a' untouched
    expect((next.children[0] as LeafNode).session.sessionId).toBe("a");
  });

  it("returns the tree unchanged when the split id is missing", () => {
    const root = split("horizontal", [leaf("a"), leaf("b")]);
    expect(resizeChild(root, "missing", 0, 0.1, 0.05)).toBe(root);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: FAIL — `resizeChild` not exported.

- [ ] **Step 3: Implement resizeChild**

Add `resizeAt` to the import and append to `apps/desktop/src/lib/paneTree.ts`:

```ts
import { equalSizes, removeSize, resizeAt } from "@/lib/paneSizes";
```

```ts
export function resizeChild(
  root: PaneNode,
  splitId: string,
  index: number,
  deltaFraction: number,
  minFraction: number,
): PaneNode {
  function recurse(node: PaneNode): PaneNode {
    if (node.type === "leaf") return node;
    if (node.id === splitId) {
      const sizes = resizeAt(node.sizes, index, deltaFraction, minFraction);
      return sizes === node.sizes ? node : { ...node, sizes };
    }
    let changed = false;
    const children = node.children.map((c) => {
      const next = recurse(c);
      if (next !== c) changed = true;
      return next;
    });
    return changed ? { ...node, children } : node;
  }
  return recurse(root);
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- paneTree`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/paneTree.ts apps/desktop/src/lib/paneTree.test.ts
git commit -m "feat: paneTree resizeChild (#9)"
```

---

## Task 7: Tree-shaped persistence + legacy migration

`RestorableLayout` becomes a serializable mirror of the tree. `toBlueprint`/`rehydrate` recurse; a migration converts legacy flat blueprints (`{ sessions[], direction, activeIndex, sizes? }`) into a tree.

**Files:**
- Modify: `apps/desktop/src/lib/sessionRestore.ts`
- Modify: `apps/desktop/src/lib/sessionRestore.test.ts`

- [ ] **Step 1: Write the failing tests**

Replace the contents of `apps/desktop/src/lib/sessionRestore.test.ts` with:

```ts
import { describe, it, expect } from "vitest";
import type { WorkspaceLayout, SplitNode, LeafNode } from "@/lib/workspaceTypes";
import { toBlueprint, rehydrate, migrateBlueprint } from "@/lib/sessionRestore";

function leaf(id: string, kind: "agent" | "terminal" = "agent", name?: string): LeafNode {
  return { id: `n-${id}`, type: "leaf", session: { sessionId: id, kind, status: "working", name } };
}

describe("sessionRestore tree blueprints", () => {
  it("round-trips a nested layout (shape, kinds, names, sizes, active)", () => {
    const inner: SplitNode = {
      id: "s-inner", type: "split", direction: "vertical",
      children: [leaf("b", "terminal", "logs"), leaf("c")], sizes: [0.3, 0.7],
    };
    const root: SplitNode = {
      id: "s-root", type: "split", direction: "horizontal",
      children: [leaf("a"), inner], sizes: [0.5, 0.5],
    };
    const layout: WorkspaceLayout = { root, activeSessionId: "c" };

    const bp = toBlueprint(layout);
    const { root: rRoot, activeSessionId } = rehydrate(bp);

    const r = rRoot as SplitNode;
    expect(r.direction).toBe("horizontal");
    expect(r.sizes).toEqual([0.5, 0.5]);
    const rInner = r.children[1] as SplitNode;
    expect(rInner.direction).toBe("vertical");
    expect(rInner.sizes).toEqual([0.3, 0.7]);
    const [rb, rc] = rInner.children as LeafNode[];
    expect(rb.session.kind).toBe("terminal");
    expect(rb.session.name).toBe("logs");
    // ids are regenerated, active is mapped back by in-order index
    expect(activeSessionId).toBe(rc.session.sessionId);
  });

  it("round-trips a single-leaf root", () => {
    const layout: WorkspaceLayout = { root: leaf("a"), activeSessionId: "a" };
    const { root, activeSessionId } = rehydrate(toBlueprint(layout));
    expect(root?.type).toBe("leaf");
    expect(activeSessionId).toBe((root as LeafNode).session.sessionId);
  });

  it("round-trips an empty (null) root", () => {
    const { root, activeSessionId } = rehydrate(toBlueprint({ root: null, activeSessionId: "" }));
    expect(root).toBeNull();
    expect(activeSessionId).toBe("");
  });

  it("migrates a legacy flat blueprint into an N-ary split", () => {
    const legacy = {
      sessions: [{ kind: "agent" as const }, { kind: "terminal" as const, name: "sh" }],
      direction: "vertical" as const,
      activeIndex: 1,
      sizes: [0.4, 0.6],
    };
    const bp = migrateBlueprint(legacy);
    expect(bp.root?.type).toBe("split");
    const split = bp.root as { type: "split"; direction: string; sizes: number[]; children: { type: string; kind?: string; name?: string }[] };
    expect(split.direction).toBe("vertical");
    expect(split.sizes).toEqual([0.4, 0.6]);
    expect(split.children.map((c) => c.kind)).toEqual(["agent", "terminal"]);
    expect(bp.activeIndex).toBe(1);
  });

  it("migrates a legacy single-session blueprint into a leaf", () => {
    const bp = migrateBlueprint({ sessions: [{ kind: "agent" as const }], direction: "horizontal" as const, activeIndex: 0 });
    expect(bp.root?.type).toBe("leaf");
  });

  it("migrates a legacy empty blueprint into null root", () => {
    const bp = migrateBlueprint({ sessions: [], direction: "horizontal" as const, activeIndex: -1 });
    expect(bp.root).toBeNull();
  });

  it("passes a tree blueprint through migrateBlueprint untouched", () => {
    const treeBp = toBlueprint({ root: leaf("a"), activeSessionId: "a" });
    expect(migrateBlueprint(treeBp)).toEqual(treeBp);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- sessionRestore`
Expected: FAIL — exports/shapes don't exist yet.

- [ ] **Step 3: Rewrite sessionRestore.ts**

Replace the contents of `apps/desktop/src/lib/sessionRestore.ts` with:

```ts
import type {
  PaneNode, LeafNode, SplitNode, Session, SplitDirection, WorkspaceLayout,
} from "@/lib/workspaceTypes";
import { normalize } from "@/lib/paneSizes";
import { makeLeaf, collectLeaves } from "@/lib/paneTree";

export type RestorableNode =
  | { type: "leaf"; kind: Session["kind"]; name?: string }
  | { type: "split"; direction: SplitDirection; sizes: number[]; children: RestorableNode[] };

export type RestorableLayout = {
  root: RestorableNode | null;
  // Index into the in-order leaf list; -1 when there is no active session.
  activeIndex: number;
};

// Legacy (1.2.0) flat blueprint shape, kept only for migration.
type LegacyRestorableLayout = {
  sessions: { kind: Session["kind"]; name?: string }[];
  direction: SplitDirection;
  activeIndex: number;
  sizes?: number[];
};

function nodeToBlueprint(node: PaneNode): RestorableNode {
  if (node.type === "leaf") {
    return { type: "leaf", kind: node.session.kind, name: node.session.name };
  }
  return {
    type: "split",
    direction: node.direction,
    sizes: node.sizes,
    children: node.children.map(nodeToBlueprint),
  };
}

export function toBlueprint(layout: WorkspaceLayout): RestorableLayout {
  const leaves = collectLeaves(layout.root);
  return {
    root: layout.root ? nodeToBlueprint(layout.root) : null,
    activeIndex: leaves.findIndex((l) => l.session.sessionId === layout.activeSessionId),
  };
}

function blueprintToNode(bp: RestorableNode): PaneNode {
  if (bp.type === "leaf") {
    return makeLeaf({ sessionId: crypto.randomUUID(), kind: bp.kind, status: "working", name: bp.name, epoch: 0 });
  }
  const children = bp.children.map(blueprintToNode);
  return {
    id: crypto.randomUUID(),
    type: "split",
    direction: bp.direction,
    children,
    sizes: normalize(bp.sizes, children.length),
  };
}

export function rehydrate(bp: RestorableLayout): { root: PaneNode | null; activeSessionId: string } {
  if (!bp.root) return { root: null, activeSessionId: "" };
  const root = blueprintToNode(bp.root);
  const leaves = collectLeaves(root);
  const i = bp.activeIndex;
  const activeSessionId = i >= 0 && i < leaves.length ? leaves[i].session.sessionId : "";
  return { root, activeSessionId };
}

function isLegacy(bp: unknown): bp is LegacyRestorableLayout {
  return !!bp && typeof bp === "object" && Array.isArray((bp as { sessions?: unknown }).sessions);
}

// Accept either a current tree blueprint or a legacy flat one and always return a tree blueprint.
export function migrateBlueprint(bp: RestorableLayout | LegacyRestorableLayout): RestorableLayout {
  if (!isLegacy(bp)) return bp;
  const { sessions, direction, activeIndex, sizes } = bp;
  if (sessions.length === 0) return { root: null, activeIndex: -1 };
  const leaves: RestorableNode[] = sessions.map((s) => ({ type: "leaf", kind: s.kind, name: s.name }));
  if (leaves.length === 1) return { root: leaves[0], activeIndex };
  return {
    root: { type: "split", direction, sizes: normalize(sizes, leaves.length), children: leaves },
    activeIndex,
  };
}
```

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- sessionRestore`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/lib/sessionRestore.ts apps/desktop/src/lib/sessionRestore.test.ts
git commit -m "feat: tree-shaped restore blueprints + legacy migration (#9)"
```

---

## Task 8: Store — tree layout actions

Flip `WorkspaceLayout` to the tree shape and rewire every layout action through `paneTree`. After this task `App.tsx` has type errors (fixed in Task 11) — verify with the store test file only.

**Files:**
- Modify: `apps/desktop/src/lib/workspaceTypes.ts`
- Modify: `apps/desktop/src/store/workspaces.ts`
- Modify: `apps/desktop/src/store/workspaces.test.ts`

- [ ] **Step 1: Flip the WorkspaceLayout type**

In `apps/desktop/src/lib/workspaceTypes.ts`, replace the `WorkspaceLayout` type with:

```ts
export type WorkspaceLayout = {
  root: PaneNode | null;
  activeSessionId: string;
};
```

- [ ] **Step 2: Write the failing store tests**

In `apps/desktop/src/store/workspaces.test.ts`, replace the `sessionStatusOf` helper (lines ~40-41) with tree-aware helpers and add a layout-actions block. Add near the top imports:

```ts
import { collectLeaves, findLeaf } from "@/lib/paneTree";
```

Replace `sessionStatusOf`:

```ts
const layoutOf = (wsId: string) => useWorkspaces.getState().layouts[wsId];
const leavesOf = (wsId: string) => collectLeaves(layoutOf(wsId).root);
const sessionStatusOf = (wsId: string, sid: string) =>
  findLeaf(layoutOf(wsId).root, sid)?.session.status;
```

Add this describe block (uses the existing `reset`, `makeWs`, `seedStore` helpers in the file):

```ts
describe("tree layout actions", () => {
  beforeEach(() => reset());

  function seedActiveWorkspace() {
    const ws = makeWs();
    useWorkspaces.setState({
      workspaces: [ws],
      activeId: ws.id,
      layouts: { [ws.id]: { root: null, activeSessionId: "" } },
      loaded: true,
    } as unknown as Parameters<typeof useWorkspaces.setState>[0]);
    return ws.id;
  }

  it("addSession seeds the first leaf, then splits the active leaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)).toHaveLength(1);
    expect(layoutOf(id).root?.type).toBe("leaf");

    useWorkspaces.getState().addSession(id);
    expect(leavesOf(id)).toHaveLength(2);
    expect(layoutOf(id).root?.type).toBe("split");
    // new session is focused
    const leaves = leavesOf(id);
    expect(layoutOf(id).activeSessionId).toBe(leaves[1].session.sessionId);
  });

  it("splitPane splits a specific pane in the requested direction and kind", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const first = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().splitPane(id, first, "horizontal", "terminal");
    expect(layoutOf(id).root?.type).toBe("split");
    const leaves = leavesOf(id);
    expect(leaves).toHaveLength(2);
    expect(leaves.some((l) => l.session.kind === "terminal")).toBe(true);
  });

  it("closeSession removes a leaf and reassigns active; last close empties root", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    useWorkspaces.getState().addSession(id);
    const [a, b] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().closeSession(id, b);
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([a]);
    expect(layoutOf(id).activeSessionId).toBe(a);
    useWorkspaces.getState().closeSession(id, a);
    expect(layoutOf(id).root).toBeNull();
    expect(layoutOf(id).activeSessionId).toBe("");
  });

  it("reorderSessions moves a leaf via moveLeaf", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id); // a
    useWorkspaces.getState().addSession(id); // b (split of [a,b])
    const [a, b] = leavesOf(id).map((l) => l.session.sessionId);
    useWorkspaces.getState().reorderSessions(id, a, b); // move a after b
    expect(leavesOf(id).map((l) => l.session.sessionId)).toEqual([b, a]);
  });

  it("applySessionEvent updates a leaf's status in place", () => {
    const id = seedActiveWorkspace();
    useWorkspaces.getState().addSession(id);
    const sid = leavesOf(id)[0].session.sessionId;
    useWorkspaces.getState().applySessionEvent(id, sid, "exited");
    expect(sessionStatusOf(id, sid)).toBe("exited");
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- workspaces`
Expected: FAIL — `root` doesn't exist on layouts, `splitPane` missing.

- [ ] **Step 4: Rewire the store**

In `apps/desktop/src/store/workspaces.ts`:

(a) Update imports near the top:

```ts
import type { Session, SplitDirection, WorkspaceLayout, PaneNode } from "@/lib/workspaceTypes";
import { collectLeaves, findLeaf, makeLeaf, splitLeaf, removeLeaf, moveLeaf, resizeChild, replaceSession } from "@/lib/paneTree";
```

Remove the now-unused `import { appendSize, removeSize, resizeAt, normalize } from "@/lib/paneSizes";` line.

(b) Replace the `State` type's layout-action signatures:

```ts
  addSession: (workspaceId: string) => void;
  addTerminalSession: (workspaceId: string) => void;
  splitPane: (workspaceId: string, sessionId: string, direction: SplitDirection, kind: Session["kind"]) => void;
  closeSession: (workspaceId: string, sessionId: string) => void;
  focusSession: (workspaceId: string, sessionId: string) => void;
  reorderSessions: (workspaceId: string, activeId: string, overId: string) => void;
  resizePane: (workspaceId: string, splitId: string, index: number, deltaPx: number, containerPx: number) => void;
  applySessionEvent: (workspaceId: string, sessionId: string, event: SessionEvent) => void;
  renameSession: (workspaceId: string, sessionId: string, name: string) => void;
  resetSession: (workspaceId: string, sessionId: string) => void;
```

(Delete the `setDirection` line.)

(c) Replace `addSessionOfKind` with a split-aware version. A split's direction depends on the kind: agent → `vertical` (Down), terminal → `horizontal` (Right):

```ts
function sessionCountOf(root: PaneNode | null): number {
  return collectLeaves(root).length;
}

function addSessionOfKind(
  set: StoreApi<State>["setState"],
  workspaceId: string,
  kind: Session["kind"],
) {
  const direction: SplitDirection = kind === "terminal" ? "horizontal" : "vertical";
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  let nextWorkspaces: Workspace[] | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout) return s;
    const session = makeSession(kind);
    const root: PaneNode = layout.root
      ? splitLeaf(layout.root, layout.activeSessionId, direction, session)
      : makeLeaf(session);
    nextWorkspaces = s.workspaces.map((w) =>
      w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
    );
    nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
    return { workspaces: nextWorkspaces, layouts: nextLayouts };
  });
  if (nextWorkspaces) void persistCache(nextWorkspaces);
  if (nextLayouts) void persistSessions(nextLayouts, useWorkspaces.getState().restorable);
}
```

(d) Replace the action implementations. `addSession`/`addTerminalSession` keep delegating to `addSessionOfKind`. Add `splitPane` and rewrite the rest:

```ts
  addSession: (workspaceId) => addSessionOfKind(set, workspaceId, "agent"),

  addTerminalSession: (workspaceId) => addSessionOfKind(set, workspaceId, "terminal"),

  splitPane: (workspaceId, sessionId, direction, kind) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session = makeSession(kind);
      const root: PaneNode = layout.root
        ? splitLeaf(layout.root, sessionId, direction, session)
        : makeLeaf(session);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      return { workspaces: nextWorkspaces, layouts: nextLayouts };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  closeSession: (workspaceId, sessionId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = removeLeaf(layout.root, sessionId);
      const remaining = collectLeaves(root);
      const activeSessionId =
        layout.activeSessionId === sessionId
          ? remaining.length
            ? remaining[remaining.length - 1].session.sessionId
            : ""
          : layout.activeSessionId;
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  focusSession: (workspaceId, sessionId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, activeSessionId: sessionId } } };
    });
    schedulePersist();
  },

  reorderSessions: (workspaceId, activeId, overId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = moveLeaf(layout.root, activeId, overId);
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  resizePane: (workspaceId, splitId, index, deltaPx, containerPx) => {
    if (containerPx <= 0) return;
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = resizeChild(layout.root, splitId, index, deltaPx / containerPx, MIN_PANE_PX / containerPx);
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) schedulePersist();
  },

  applySessionEvent: (workspaceId, sessionId, event) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({
        ...sess,
        status: reduceStatus(sess.status, event, sess.kind),
      }));
      if (root === layout.root) return s;
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
    });
  },

  renameSession: (workspaceId, sessionId, name) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, name: name || undefined }));
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  resetSession: (workspaceId, sessionId) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({
        ...sess,
        epoch: (sess.epoch ?? 0) + 1,
        status: "working" as const,
      }));
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
    });
  },
```

(e) Fix the `load` and `open` paths to use the tree shape and migration. In `load`, route persisted blueprints through `migrateBlueprint` and seed empty layouts:

Replace the import line:

```ts
import { toBlueprint, rehydrate, migrateBlueprint, type RestorableLayout } from "@/lib/sessionRestore";
```

Replace the `deriveLegacyBlueprints` function body and the `load` blueprint-seeding loop:

```ts
function deriveLegacyBlueprints(
  legacy: Record<string, WorkspaceLayout> | undefined,
): Record<string, RestorableLayout> {
  if (!legacy) return {};
  const out: Record<string, RestorableLayout> = {};
  for (const [id, layout] of Object.entries(legacy)) out[id] = toBlueprint(layout);
  return out;
}
```

In `load`, where layouts are seeded from `savedSessions`, replace the loop body:

```ts
    const layouts: Record<string, WorkspaceLayout> = {};
    const restorable: Record<string, RestorableLayout> = {};
    for (const [id, raw] of Object.entries(savedSessions)) {
      if (cached.some((w) => w.id === id)) {
        const bp = migrateBlueprint(raw as RestorableLayout);
        restorable[id] = bp;
        layouts[id] = { root: null, activeSessionId: "" };
      }
    }
```

In `open`, replace the layout default and rehydrate block:

```ts
    let layout: WorkspaceLayout = s.layouts[id] ?? { root: null, activeSessionId: "" };
    let restorable = s.restorable;

    if (s.restorable[id] && !layout.root) {
      const bp = s.restorable[id];
      const { root, activeSessionId } = rehydrate(bp);
      layout = { root, activeSessionId };
      const { [id]: _consumed, ...rest } = s.restorable;
      restorable = rest;
      workspaces = workspaces.map((w) => (w.id === id ? { ...w, sessionCount: collectLeaves(root).length } : w));
    }
```

(f) `persistSessions` already calls `toBlueprint(layouts[id])`, which now takes the tree layout — no change needed there beyond the new `toBlueprint` signature (handled in Task 7).

- [ ] **Step 5: Run the store tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- workspaces`
Expected: PASS. (Full `typecheck` still fails on `App.tsx`; that's expected until Task 11.)

- [ ] **Step 6: Commit**

```bash
git add apps/desktop/src/lib/workspaceTypes.ts apps/desktop/src/store/workspaces.ts apps/desktop/src/store/workspaces.test.ts
git commit -m "feat: tree-based workspace layout store actions (#9)"
```

---

## Task 9: SessionPane — tree drag + split controls

Swap `useSortable` (flat-list) for `useDraggable` + `useDroppable` (a leaf is both a drag source and a drop target), and add Split Right / Split Down buttons to the pane header.

**Files:**
- Modify: `apps/desktop/src/components/SessionPane.tsx`
- Modify: `apps/desktop/src/components/SessionPane.test.tsx`

- [ ] **Step 1: Write the failing test**

Add to `apps/desktop/src/components/SessionPane.test.tsx` a test asserting the split buttons call back. First inspect the existing mocks at the top of that file; then add (adjust the render helper to match the file's existing `renderPane`/props factory):

```ts
import { fireEvent } from "@testing-library/react";

it("invokes onSplit with direction when split buttons are clicked", () => {
  const onSplit = vi.fn();
  renderPane({ onSplit }); // renderPane is the file's existing helper; pass onSplit through
  fireEvent.click(screen.getByTitle("Split right"));
  expect(onSplit).toHaveBeenCalledWith("horizontal");
  fireEvent.click(screen.getByTitle("Split down"));
  expect(onSplit).toHaveBeenCalledWith("vertical");
});
```

If the file has no `renderPane` helper, render `<SessionPane {...baseProps} onSplit={onSplit} />` with `baseProps` mirroring the other tests in the file.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- SessionPane`
Expected: FAIL — `onSplit` prop and split buttons don't exist.

- [ ] **Step 3: Update SessionPane**

In `apps/desktop/src/components/SessionPane.tsx`:

(a) Replace the dnd imports:

```ts
import { useDraggable, useDroppable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Download, X, RotateCcw, Maximize2, Minimize2, SplitSquareHorizontal, SplitSquareVertical } from "lucide-react";
```

(b) Add `onSplit` to `Props`:

```ts
  onSplit: (direction: SplitDirection) => void;
```

and import the type:

```ts
import type { Session, SplitDirection } from "@/store/workspaces";
```

(c) Replace the `useSortable` call with draggable + droppable:

```ts
  const draggable = useDraggable({ id: session.sessionId });
  const droppable = useDroppable({ id: session.sessionId });
  const { attributes, listeners, transform, isDragging } = draggable;
  const setNodeRef = (el: HTMLElement | null) => {
    draggable.setNodeRef(el);
    droppable.setNodeRef(el);
  };
```

(d) Update the root `<div>` style to drop `transition` (no longer provided) and keep `transform`/`flexGrow`. Add a drop-over ring using `droppable.isOver`:

```ts
      style={{
        transform: CSS.Translate.toString(transform),
        flexGrow,
        ...(ring ? { boxShadow: `inset 0 0 0 1px ${ring.color}, 0 0 8px ${ring.glow}` } : {}),
      }}
```

and add `droppable.isOver && "ring-1 ring-amber/60"` to the `cn(...)` class list (next to `isDragging && "opacity-40"`).

(e) Add the two split buttons in the header, immediately before the fullscreen button (which has `className="ml-auto ..."` — move `ml-auto` to the first split button so the controls right-align together):

```tsx
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onSplit("horizontal"); }}
          className="ml-auto rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title="Split right"
        >
          <SplitSquareHorizontal className="size-3" />
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onSplit("vertical"); }}
          className="rounded p-0.5 text-muted-foreground/25 transition-colors hover:bg-muted/60 hover:text-foreground"
          tabIndex={-1}
          title="Split down"
        >
          <SplitSquareVertical className="size-3" />
        </button>
```

Then remove the `ml-auto` from the existing fullscreen button's className so the split buttons own the right-alignment.

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- SessionPane`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/SessionPane.tsx apps/desktop/src/components/SessionPane.test.tsx
git commit -m "feat: SessionPane tree drag + split controls (#9)"
```

---

## Task 10: PaneTreeView recursive renderer

A recursive organism: a leaf renders one `SessionPane`; a split renders a flex row/column of child `PaneTreeView`s with a `ResizeHandle` between adjacent children. It measures its own container to convert divider pixel deltas to fractions via the store's `resizePane`.

**Files:**
- Create: `apps/desktop/src/components/organisms/PaneTreeView.tsx`
- Create: `apps/desktop/src/components/organisms/PaneTreeView.test.tsx`

- [ ] **Step 1: Write the failing test**

Create `apps/desktop/src/components/organisms/PaneTreeView.test.tsx`:

```tsx
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { LeafNode, SplitNode, PaneNode } from "@/lib/workspaceTypes";

// The store is used by PaneTreeView for resizePane; stub it.
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (selector: (s: { resizePane: () => void }) => unknown) => selector({ resizePane: vi.fn() }),
}));

import { PaneTreeView } from "@/components/organisms/PaneTreeView";

const leaf = (id: string): LeafNode => ({ id: `n-${id}`, type: "leaf", session: { sessionId: id, kind: "agent", status: "working" } });

// renderLeaf stand-in: a div per leaf with a button that reports a split request.
function makeRenderLeaf(onSplit: (sid: string) => void) {
  return (l: LeafNode) => (
    <div data-testid={`pane-${l.session.sessionId}`}>
      <button onClick={() => onSplit(l.session.sessionId)}>split-{l.session.sessionId}</button>
    </div>
  );
}

function renderTree(node: PaneNode, onSplit = vi.fn()) {
  render(<PaneTreeView node={node} workspaceId="ws1" renderLeaf={makeRenderLeaf(onSplit)} />);
  return { onSplit };
}

describe("PaneTreeView", () => {
  it("renders every leaf in a nested tree", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), { id: "s2", type: "split", direction: "vertical", children: [leaf("b"), leaf("c")], sizes: [0.5, 0.5] }],
      sizes: [0.5, 0.5],
    };
    renderTree(tree);
    expect(screen.getByTestId("pane-a")).toBeInTheDocument();
    expect(screen.getByTestId("pane-b")).toBeInTheDocument();
    expect(screen.getByTestId("pane-c")).toBeInTheDocument();
  });

  it("renders a bare leaf root via renderLeaf", () => {
    const { onSplit } = renderTree(leaf("a"));
    fireEvent.click(screen.getByText("split-a"));
    expect(onSplit).toHaveBeenCalledWith("a");
  });
});
```

> **Note for the implementer:** the test pins the contract — `PaneTreeView` recurses to render every leaf through the `renderLeaf` render-prop, and renders a bare leaf root. `App.tsx` owns all the real `SessionPane` wiring (commands, handlers, fullscreen, `onSplit`) inside the `renderLeaf` it passes in; `PaneTreeView` only knows `node`, `workspaceId`, and `renderLeaf`.

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @atelier/desktop test -- PaneTreeView`
Expected: FAIL — component does not exist.

- [ ] **Step 3: Implement PaneTreeView**

Create `apps/desktop/src/components/organisms/PaneTreeView.tsx`. The component recurses over the tree; `App.tsx` supplies `renderLeaf` so all the `SessionPane` wiring (commands, handlers, fullscreen filtering) stays in one place:

```tsx
import { Fragment, useRef, type ReactNode } from "react";
import type { PaneNode, LeafNode } from "@/lib/workspaceTypes";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { useWorkspaces } from "@/store/workspaces";

type Props = {
  node: PaneNode;
  workspaceId: string;
  renderLeaf: (leaf: LeafNode) => ReactNode;
};

export function PaneTreeView({ node, workspaceId, renderLeaf }: Props) {
  const resizePane = useWorkspaces((s) => s.resizePane);
  const containerRef = useRef<HTMLDivElement | null>(null);

  if (node.type === "leaf") {
    return <>{renderLeaf(node)}</>;
  }

  const horiz = node.direction === "horizontal";

  return (
    <div
      ref={containerRef}
      className={`flex min-h-0 min-w-0 flex-1 gap-1 ${horiz ? "flex-row" : "flex-col"}`}
    >
      {node.children.map((child, index) => {
        const isLast = index === node.children.length - 1;
        return (
          <Fragment key={child.id}>
            <div className="flex min-h-0 min-w-0 flex-col" style={{ flexGrow: node.sizes[index], flexBasis: 0 }}>
              <PaneTreeView node={child} workspaceId={workspaceId} renderLeaf={renderLeaf} />
            </div>
            {!isLast && (
              <ResizeHandle
                orientation={horiz ? "horizontal" : "vertical"}
                onResize={(delta) => {
                  const el = containerRef.current;
                  if (!el) return;
                  resizePane(workspaceId, node.id, index, delta, horiz ? el.clientWidth : el.clientHeight);
                }}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
```

> Update the test's mock props/prop names to match this signature (`node`, `workspaceId`, `renderLeaf`). For the leaf-split assertion, have the test's `renderLeaf` return the mocked `SessionPane` wired to call `onSplitPane`.

- [ ] **Step 4: Run the tests and verify they pass**

Run: `pnpm --filter @atelier/desktop test -- PaneTreeView`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/desktop/src/components/organisms/PaneTreeView.tsx apps/desktop/src/components/organisms/PaneTreeView.test.tsx
git commit -m "feat: recursive PaneTreeView renderer (#9)"
```

---

## Task 11: App.tsx integration

Replace the flat pane-mapping block with `PaneTreeView`, switch DnD to `@dnd-kit/core` move semantics, remove the header H/V toggle, and add the `Ctrl+Alt+Arrow` split shortcuts. **Also migrate every other consumer of the old flat `layout.sessions`/`layout.direction` shape** so the full project typechecks. After this task the full app typechecks and runs.

**Files:**
- Modify: `apps/desktop/src/App.tsx`
- Modify: `apps/desktop/src/components/Sidebar.tsx` (reads `layouts[id]?.sessions`)
- Modify: `apps/desktop/src/lib/notifications.ts` (`diffTransitions` iterates `layout.sessions`)
- Modify: `apps/desktop/src/lib/notifications.test.ts` (its `layout()` helper builds the old flat shape)
- Modify: `apps/desktop/src/lib/useNotificationWatcher.ts` (`buildMessage` reads `layout.sessions`)
- Modify: `apps/desktop/src/lib/sessionRestore.ts` (remove now-unused `LeafNode`/`SplitNode` imports flagged by `tsc` TS6196, if present)

- [ ] **Step 1: Update imports and remove sortable usage**

In `apps/desktop/src/App.tsx`:

- Remove the `@dnd-kit/sortable` import block (`SortableContext`, `horizontalListSortingStrategy`, `verticalListSortingStrategy`).
- Remove `Columns2`, `Rows2` from the `lucide-react` import (the toggle is gone); keep `Plus`, `SquareTerminal`, `PanelRightClose`, `PanelRightOpen`.
- Remove the `normalize` import from `@/lib/paneSizes` (no longer used here).
- Add `import { PaneTreeView } from "@/components/organisms/PaneTreeView";` and `import { collectLeaves } from "@/lib/paneTree";`.
- Replace `setDirection` selector with `splitPane`:

```ts
  const splitPane = useWorkspaces((s) => s.splitPane);
```

(remove the `const setDirection = ...` and `const isHorizontal = ...` lines).

- [ ] **Step 2: Add Ctrl+Alt+Arrow shortcuts**

In `handleShortcut`, add before the final `return false;`:

```ts
      if (e.ctrlKey && e.altKey && (e.key === "ArrowRight" || e.key === "ArrowDown")) {
        const sid = activeLayout?.activeSessionId;
        if (activeId && sid) {
          splitPane(activeId, sid, e.key === "ArrowRight" ? "horizontal" : "vertical", "agent");
        }
        return true;
      }
```

Also keep `Ctrl+Shift+T` (already calls `addSession`, which now splits the active leaf down) and `Ctrl+Shift+S` (calls `addTerminalSession`, splits right with a terminal). Add `activeLayout`, `splitPane` to the `useCallback` deps array.

- [ ] **Step 3: Remove the header H/V toggle button**

Delete the first `<Button>` in the `activeLayout && (...)` header group — the one whose `title` is `` `Switch to ${...} split` `` and renders `Rows2`/`Columns2`. Keep the "New terminal" and "New session" buttons.

- [ ] **Step 4: Replace the title-bar active-session lookup**

The title `useEffect` uses `activeLayout.sessions.find(...)` and `.indexOf(...)`, which no longer exist. Replace with leaf collection:

```ts
    const leaves = collectLeaves(activeLayout.root);
    const activeLeaf = leaves.find((l) => l.session.sessionId === activeLayout.activeSessionId);
    if (!activeLeaf) {
      void win.setTitle(activeWorkspace.name + " — Atelier");
      return;
    }
    const activeSession = activeLeaf.session;
    const idx = leaves.indexOf(activeLeaf);
```

(Keep the rest of that effect — `defaultLabel`, `statusSuffix`, `setTitle` — unchanged; it already references `activeSession` and `idx`.)

- [ ] **Step 5: Replace the per-workspace render block**

Replace the entire `{Object.entries(layouts).map(([wsId, layout]) => { ... })}` block with a tree-based one. The `DndContext` stays per-workspace; the empty state shows when `layout.root` is null; otherwise `PaneTreeView` renders the tree with a `renderLeaf` that builds `SessionPane`:

```tsx
              {Object.entries(layouts).map(([wsId, layout]) => {
                const isActiveWs = wsId === activeId;
                const ws = workspaces.find((w) => w.id === wsId);
                if (!ws) return null;
                const leaves = collectLeaves(layout.root);
                const fsId = leaves.some((l) => l.session.sessionId === fullscreenSessionId)
                  ? fullscreenSessionId
                  : undefined;
                return (
                  <DndContext
                    key={wsId}
                    sensors={sensors}
                    collisionDetection={closestCenter}
                    onDragEnd={isActiveWs ? handleDragEnd : () => {}}
                  >
                    <div
                      className={`absolute inset-0 gap-1 p-1 ${isActiveWs ? "flex" : "invisible pointer-events-none flex"}`}
                      aria-hidden={!isActiveWs}
                    >
                      {!layout.root ? (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-4">
                          <p className="font-mono text-xs tracking-widest text-muted-foreground/40 uppercase">
                            No active sessions
                          </p>
                          <div className="flex items-center gap-2">
                            <Button variant="outline" size="sm" onClick={() => addSession(wsId)}>
                              <Plus className="size-3.5" /> New session
                            </Button>
                            <Button variant="outline" size="sm" onClick={() => addTerminalSession(wsId)}>
                              <SquareTerminal className="size-3.5" /> New terminal
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <PaneTreeView
                          node={layout.root}
                          workspaceId={wsId}
                          renderLeaf={(leaf) => {
                            const session = leaf.session;
                            const index = leaves.indexOf(leaf);
                            const cmd =
                              session.kind === "terminal"
                                ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                : buildCommand(ws.agentId, ws.folder, ws.remoteHost);
                            return (
                              <SessionPane
                                key={`${session.sessionId}:${session.epoch ?? 0}`}
                                session={session}
                                index={index}
                                flexGrow={1}
                                isActive={session.sessionId === layout.activeSessionId && isActiveWs}
                                workspaceId={wsId}
                                ptyId={`${session.sessionId}:${session.epoch ?? 0}`}
                                command={cmd.command}
                                args={cmd.args}
                                cwd={cmd.cwd}
                                fontSize={terminalFontSize}
                                isFullscreen={session.sessionId === fsId}
                                hidden={!!fsId && session.sessionId !== fsId}
                                visible={isActiveWs && (!fsId || session.sessionId === fsId)}
                                onSplit={(direction) => splitPane(wsId, session.sessionId, direction, "agent")}
                                onToggleFullscreen={() =>
                                  setFullscreenSessionId((cur) =>
                                    cur === session.sessionId ? undefined : session.sessionId,
                                  )
                                }
                                onReset={() => resetSession(wsId, session.sessionId)}
                                onFocus={() => {
                                  if (!isActiveWs) return;
                                  focusSession(wsId, session.sessionId);
                                  applySessionEvent(wsId, session.sessionId, "focused");
                                }}
                                onClose={() => {
                                  setFullscreenSessionId((cur) =>
                                    cur === session.sessionId ? undefined : cur,
                                  );
                                  closeSession(wsId, session.sessionId);
                                }}
                                onExit={() => {
                                  applySessionEvent(wsId, session.sessionId, "exited");
                                  const label = session.name ?? (session.kind === "terminal" ? "Shell" : `Session #${String(index + 1).padStart(2, "0")}`);
                                  toast(`${label} exited`, { description: ws.name, duration: 4000 });
                                }}
                                onEvent={(ev) => applySessionEvent(wsId, session.sessionId, ev)}
                                env={ws.env}
                                onRename={(name) => renameSession(wsId, session.sessionId, name)}
                                onShortcut={isActiveWs ? handleShortcut : () => false}
                              />
                            );
                          }}
                        />
                      )}
                    </div>
                  </DndContext>
                );
              })}
```

Notes:
- `flexGrow={1}` is passed to `SessionPane` because the **wrapper div in `PaneTreeView` now owns the split sizing** (`flexGrow={node.sizes[index]}`). The leaf just fills its wrapper.
- `sessionContainerRef` is no longer used by the render block (each split owns its own ref inside `PaneTreeView`). Remove the `sessionContainerRef` declaration and the `ref={isActiveWs ? sessionContainerRef : undefined}` usage.

- [ ] **Step 6: Simplify handleDragEnd**

`handleDragEnd` already calls `reorderSessions(activeId, active.id, over.id)` — that now routes to `moveLeaf`. No change needed beyond confirming it compiles (the `over`/`active` ids are session ids).

- [ ] **Step 7: Migrate the other flat-shape consumers**

`App.tsx` is not the only file that read the old flat `layout.sessions`. The Task 8 type flip also broke these — migrate each to derive sessions from the tree via `collectLeaves(layout.root).map((l) => l.session)`. Replace the indicated lines verbatim.

**`apps/desktop/src/lib/notifications.ts`** — `diffTransitions` iterates `layout.sessions` and `before?.sessions`. Add the import and rewrite the loop:

```ts
import type { WorkspaceLayout } from "@/lib/workspaceTypes";
import { collectLeaves } from "@/lib/paneTree";
```

```ts
export function diffTransitions(
  prev: Record<string, WorkspaceLayout>,
  next: Record<string, WorkspaceLayout>,
): Transition[] {
  const out: Transition[] = [];
  for (const [workspaceId, layout] of Object.entries(next)) {
    const before = prev[workspaceId];
    const beforeSessions = before ? collectLeaves(before.root).map((l) => l.session) : [];
    for (const session of collectLeaves(layout.root).map((l) => l.session)) {
      const prevStatus = beforeSessions.find((s) => s.sessionId === session.sessionId)?.status;
      if (prevStatus === undefined) continue;
      if (prevStatus === session.status) continue;
      if ((TRIGGERS as string[]).includes(session.status)) {
        out.push({ workspaceId, sessionId: session.sessionId, status: session.status as NotifyTrigger });
      }
    }
  }
  return out;
}
```

**`apps/desktop/src/lib/notifications.test.ts`** — its `layout()` helper builds the old flat shape. Replace it with a tree-shaped builder that produces the same in-order sessions (so all existing `diffTransitions` assertions still hold):

```ts
import type { WorkspaceLayout, Session, PaneNode } from "@/lib/workspaceTypes";
import { makeLeaf } from "@/lib/paneTree";

const layout = (sessions: { sessionId: string; status: string }[]): WorkspaceLayout => {
  const leaves = sessions.map((s) => makeLeaf(s as unknown as Session));
  const root: PaneNode | null =
    leaves.length === 0
      ? null
      : leaves.length === 1
      ? leaves[0]
      : { id: "s", type: "split", direction: "horizontal", children: leaves, sizes: leaves.map(() => 1 / leaves.length) };
  return { root, activeSessionId: "" };
};
```

(Keep the rest of `notifications.test.ts` unchanged — only the `layout` helper and its imports change.)

**`apps/desktop/src/lib/useNotificationWatcher.ts`** — `buildMessage` reads `state.layouts[t.workspaceId]?.sessions ?? []`. Add `import { collectLeaves } from "@/lib/paneTree";` and replace that line:

```ts
  const sessions = collectLeaves(state.layouts[t.workspaceId]?.root ?? null).map((l) => l.session);
```

(The rest of `buildMessage` — `findIndex`, `label`, `sessions.length` — works unchanged on the derived array.)

**`apps/desktop/src/components/Sidebar.tsx`** — two call sites read `layouts[ws.id]?.sessions`. Add `import { collectLeaves } from "@/lib/paneTree";`. At each site (lines ~68 and ~168/174), derive sessions once and reuse:

```ts
const sessions = collectLeaves(layouts[ws.id]?.root ?? null).map((l) => l.session);
const status = aggregateStatus(sessions);
// ...and where sessionCount was `layouts[ws.id]?.sessions.length ?? 0`:
sessionCount={sessions.length}
```

(If the two call sites are in different scopes, derive `sessions` in each. `aggregateStatus` already takes a `Session[]`.)

**`apps/desktop/src/lib/sessionRestore.ts`** — if `pnpm -r typecheck` reports TS6196 unused `LeafNode`/`SplitNode` in this file's import, remove the unused names from the import (keep the ones still referenced).

- [ ] **Step 8: Typecheck, test, and run the app**

Run: `pnpm -r typecheck`
Expected: PASS (no remaining `layout.sessions`/`setDirection` references).

Run: `pnpm --filter @atelier/desktop test`
Expected: PASS (all suites).

Manual smoke (from `apps/desktop/`): `pnpm tauri:dev`, then:
- Create/open a workspace → "No active sessions" → New session → one pane.
- Use the pane's **Split right** / **Split down** buttons → nested panes appear.
- `Ctrl+Alt+→` / `Ctrl+Alt+↓` split the focused pane.
- Drag a pane from one row onto a pane in another row → it moves there; both rows equalize.
- Resize dividers at depth > 1.
- Close panes → single-child splits collapse.

- [ ] **Step 9: Commit**

```bash
git add apps/desktop/src/App.tsx apps/desktop/src/components/Sidebar.tsx apps/desktop/src/lib/notifications.ts apps/desktop/src/lib/notifications.test.ts apps/desktop/src/lib/useNotificationWatcher.ts apps/desktop/src/lib/sessionRestore.ts
git commit -m "feat: render workspaces as a recursive pane tree (#9)"
```

---

## Task 12: Documentation

**Files:**
- Modify: `docs/architecture.md`
- Modify: `docs/phases/1.2.0.md`

- [ ] **Step 1: Update architecture.md**

Find the section describing the workspace layout / multi-session model and replace the flat-layout description with the tree model. Add a paragraph:

```markdown
### Pane layout (recursive tree)

A workspace's layout is a recursive tree (`WorkspaceLayout { root: PaneNode | null, activeSessionId }`).
A `PaneNode` is either a `LeafNode` (one `Session`) or a `SplitNode` (a `direction`, an ordered
`children` array, and a parallel `sizes` array summing to 1). All tree mutations are pure functions
in `src/lib/paneTree.ts` (`splitLeaf`, `removeLeaf`, `moveLeaf`, `resizeChild`, plus
`collectLeaves`/`findLeaf`/`replaceSession`), reused per split node by `src/lib/paneSizes.ts`.
`PaneTreeView` renders the tree recursively: a leaf renders one `SessionPane`; a split renders a
flex row/column of children with a `ResizeHandle` between each. Splitting a pane in its parent's
direction inserts a sibling; splitting in the opposite direction nests a new split. Drag-moving a
pane onto another removes it from its branch (collapsing a single-child split) and re-tiles it next
to the target, equalizing both affected splits. Layouts persist as a serialized tree blueprint with a
migration from the legacy 1.2.0 flat shape.
```

- [ ] **Step 2: Lift the depth-1 limitation note in the phase doc**

In `docs/phases/1.2.0.md`, update the line:

```markdown
- Recursive / nested splits (depth of 1 only — all sessions share one split direction)
```

to:

```markdown
- ~~Recursive / nested splits (depth of 1 only)~~ — shipped: arbitrary-depth pane tiling (#9)
```

- [ ] **Step 3: Commit**

```bash
git add docs/architecture.md docs/phases/1.2.0.md
git commit -m "docs: document recursive pane tree model (#9)"
```

---

## Final verification

- [ ] `pnpm -r typecheck` → PASS
- [ ] `pnpm -r test` → PASS
- [ ] Manual smoke per Task 11 Step 7 covers all three acceptance criteria: independent split (depth > 1), recursive render, and focus/close/reorder/resize at every depth.
