import type { PaneNode, LeafNode, SplitNode, Session, SplitDirection } from "@/lib/workspaceTypes";
import { equalSizes, removeSize, resizeAt } from "@/lib/paneSizes";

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

function removeLeafWith(
  root: PaneNode,
  sessionId: string,
  equalize: boolean,
): PaneNode | null {
  function recurse(node: PaneNode): PaneNode | null {
    if (node.type === "leaf") return node.session.sessionId === sessionId ? null : node;
    const idx = node.children.findIndex(
      (c) => c.type === "leaf" && c.session.sessionId === sessionId,
    );
    if (idx !== -1) {
      const children = node.children.filter((_, i) => i !== idx);
      if (children.length === 1) return children[0];
      const sizes = equalize ? equalSizes(children.length) : removeSize(node.sizes, idx);
      return { ...node, children, sizes };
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

export function removeLeaf(root: PaneNode, sessionId: string): PaneNode | null {
  return removeLeafWith(root, sessionId, false);
}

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
  return removeLeafWith(root, sessionId, true);
}

export function pruneKind(root: PaneNode | null, kind: Session["kind"]): PaneNode | null {
  if (!root) return null;
  if (root.type === "leaf") return root.session.kind === kind ? null : root;

  const children: PaneNode[] = [];
  const sizes: number[] = [];
  root.children.forEach((child, i) => {
    const pruned = pruneKind(child, kind);
    if (pruned) {
      children.push(pruned);
      sizes.push(root.sizes[i]);
    }
  });

  if (children.length === 0) return null;
  if (children.length === 1) return children[0];
  const total = sizes.reduce((a, b) => a + b, 0);
  return { ...root, children, sizes: sizes.map((s) => s / total) };
}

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
