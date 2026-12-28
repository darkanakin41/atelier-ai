import { sessionLabel } from "@/lib/sessionLabel";
import type { PaneNode, LeafNode, SplitNode, Session, SplitDirection, DropZone, WorkspaceLayout } from "@/lib/workspaceTypes";
import { ptyIdFor } from "@/lib/workspaceTypes";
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

// The model actually driving the focused pane: its own launch override when
// one was resolved at spawn time, otherwise the workspace's launch default —
// a non-agent pane (no launchOptions) or a plain override-less agent pane both
// fall through to that default rather than rendering blank. `??` (not `||`)
// so an explicit "" ("no model", #507) is kept rather than mislabeled with
// the fallback — StatusBar already renders "" as no model chip.
export function resolveActiveModel(
  layout: WorkspaceLayout | undefined,
  fallbackModel: string | undefined,
): string | undefined {
  if (!layout) return undefined;
  const leaf = findLeaf(layout.root, layout.activeSessionId);
  return leaf?.session.launchOptions?.model ?? fallbackModel;
}

// Reverse-lookup a live PTY id back to the workspace/session leaf that owns it,
// across every open workspace's layout — not just the active one. Used wherever
// something needs to act on a session by its Rust-side ptyId alone (background
// process lifecycle, app-lifetime status listeners) without already knowing
// which workspace it belongs to.
export function findLeafByPtyId(
  layouts: Record<string, WorkspaceLayout>,
  ptyId: string,
): { workspaceId: string; sessionId: string } | undefined {
  for (const [workspaceId, layout] of Object.entries(layouts)) {
    const leaf = collectLeaves(layout.root).find((l) => ptyIdFor(l.session) === ptyId);
    if (leaf) return { workspaceId, sessionId: leaf.session.sessionId };
  }
  return undefined;
}

export function findSessionByPtyId(layouts: Record<string, WorkspaceLayout>, ptyId: string): Session | undefined {
  return Object.values(layouts)
    .flatMap((layout) => collectLeaves(layout.root))
    .find((l) => ptyIdFor(l.session) === ptyId)?.session;
}

// Where text for a pane goes when the user names none: the last-focused pane if
// `accepts` allows it, else the first allowed one in the layout.
export function findInputTarget(
  layout: WorkspaceLayout | undefined,
  lastFocusedPtyId: string | undefined,
  accepts: (session: Session) => boolean,
): Session | undefined {
  const sessions = collectLeaves(layout?.root ?? null).map((l) => l.session).filter(accepts);
  return sessions.find((s) => ptyIdFor(s) === lastFocusedPtyId) ?? sessions[0];
}

export type AgentTarget = Pick<Session, "sessionId" | "epoch"> & { label: string };

// Text Atelier composes for an agent goes to a running agent, never to a shell pane.
export function findAgentTarget(
  layout: WorkspaceLayout | undefined,
  lastFocusedPtyId: string | undefined,
): AgentTarget | undefined {
  const session = findInputTarget(layout, lastFocusedPtyId, isRunningAgent);
  return session && runningAgentTarget(layout, session.sessionId);
}

/** This one pane as a target, or undefined when it is not a running agent. */
export function runningAgentTarget(layout: WorkspaceLayout | undefined, sessionId: string): AgentTarget | undefined {
  const sessions = collectLeaves(layout?.root ?? null).map((l) => l.session);
  const index = sessions.findIndex((s) => s.sessionId === sessionId);
  const session = sessions[index];
  if (!session || !isRunningAgent(session)) return undefined;
  return { sessionId, epoch: session.epoch, label: sessionLabel(session, index) };
}

function isRunningAgent(session: Session): boolean {
  return session.kind === "agent" && session.status !== "exited";
}

export function replaceSession(
  node: PaneNode,
  sessionId: string,
  fn: (s: Session) => Session,
): PaneNode {
  if (node.type === "leaf") {
    if (node.session.sessionId !== sessionId) return node;
    const next = fn(node.session);
    return next === node.session ? node : { ...node, session: next };
  }
  let changed = false;
  const children = node.children.map((c) => {
    const next = replaceSession(c, sessionId, fn);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

function insertAt<T>(items: T[], index: number, item: T): T[] {
  return [...items.slice(0, index), item, ...items.slice(index)];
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

// Rebuild the tree, replacing the node identified by `nodeId` with `replacement`.
function replaceNode(node: PaneNode, nodeId: string, replacement: PaneNode): PaneNode {
  if (node.id === nodeId) return replacement;
  if (node.type === "leaf") return node;
  let changed = false;
  const children = node.children.map((c) => {
    const next = replaceNode(c, nodeId, replacement);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

// Recursively map every leaf through `fn`, rebuilding split nodes only along
// changed paths (referential equality preserved for untouched subtrees).
function mapLeaves(node: PaneNode, fn: (leaf: LeafNode) => PaneNode): PaneNode {
  if (node.type === "leaf") return fn(node);
  let changed = false;
  const children = node.children.map((c) => {
    const next = mapLeaves(c, fn);
    if (next !== c) changed = true;
    return next;
  });
  return changed ? { ...node, children } : node;
}

// Insert `source` beside the target leaf within `parent`, equalizing sizes.
// `source` is filtered out of the children first so a same-parent reorder does
// not duplicate it (a no-op when the caller already removed it from the tree).
function insertBeside(
  tree: PaneNode,
  parent: SplitNode,
  source: LeafNode,
  targetId: string,
  before: boolean,
): PaneNode {
  const children = parent.children.filter(
    (c) => !(c.type === "leaf" && c.session.sessionId === source.session.sessionId),
  );
  const targetIdx = children.findIndex(
    (c) => c.type === "leaf" && c.session.sessionId === targetId,
  );
  children.splice(before ? targetIdx : targetIdx + 1, 0, source);
  const rebuilt: SplitNode = { ...parent, children, sizes: equalSizes(children.length) };
  return replaceNode(tree, parent.id, rebuilt);
}

export function dropLeaf(root: PaneNode, sourceId: string, targetId: string, zone: DropZone): PaneNode {
  if (sourceId === targetId) return root;
  const sourceLeaf = findLeaf(root, sourceId);
  const targetLeaf = findLeaf(root, targetId);
  if (!sourceLeaf || !targetLeaf) return root;
  const source: LeafNode = sourceLeaf;
  const target: LeafNode = targetLeaf;

  if (zone === "center") {
    // A two-step replaceSession(sourceId) then replaceSession(targetId) is unsafe: after
    // the first call, the source leaf temporarily carries the target's sessionId, so the
    // second call (which replaces ALL leaves matching that id) matches both leaves and
    // clobbers the swap. Walk once, matching both ids against the ORIGINAL tree's ids.
    return mapLeaves(root, (leaf) => {
      if (leaf.session.sessionId === sourceId) return { ...leaf, session: target.session };
      if (leaf.session.sessionId === targetId) return { ...leaf, session: source.session };
      return leaf;
    });
  }

  const direction: SplitDirection = zone === "left" || zone === "right" ? "horizontal" : "vertical";
  const before = zone === "top" || zone === "left";

  const sParent = findParentSplit(root, sourceId);
  const tParent = findParentSplit(root, targetId);

  // Same parent split, matching axis → reorder in place, equalize.
  if (sParent && tParent && sParent.id === tParent.id && tParent.direction === direction) {
    return insertBeside(root, sParent, source, targetId, before);
  }

  // Cross-branch, matching axis → remove source, insert as a sibling of the target.
  if (tParent && tParent.direction === direction) {
    const afterRemove = removeForMove(root, sourceId);
    if (!afterRemove) return root;
    const destParent = findParentSplit(afterRemove, targetId);
    if (!destParent) return root;
    return insertBeside(afterRemove, destParent, source, targetId, before);
  }

  // Mismatched axis (or target has no parent — root leaf) → wrap target in a new split.
  const afterRemove = removeForMove(root, sourceId);
  if (!afterRemove) return root;

  return mapLeaves(afterRemove, (leaf) =>
    leaf.session.sessionId !== targetId
      ? leaf
      : {
          id: crypto.randomUUID(),
          type: "split",
          direction,
          children: before ? [source, leaf] : [leaf, source],
          sizes: equalSizes(2),
        },
  );
}

// Like removeLeaf, but equalizes the parent split's sizes instead of renormalizing
// proportionally — used by dropLeaf so the source row redistributes evenly.
function removeForMove(root: PaneNode, sessionId: string): PaneNode | null {
  return removeLeafWith(root, sessionId, true);
}

function findNode(node: PaneNode, nodeId: string): PaneNode | undefined {
  if (node.id === nodeId) return node;
  if (node.type === "leaf") return undefined;
  for (const c of node.children) {
    const found = findNode(c, nodeId);
    if (found) return found;
  }
  return undefined;
}

/** Where a pane was: its split as it was then, or none when the pane was alone. */
export type PanePlace = { leafId: string; split?: SplitNode; index: number };

export function placeOf(root: PaneNode, sessionId: string): PanePlace | undefined {
  const leaf = findLeaf(root, sessionId);
  if (!leaf) return undefined;
  const split = findParentSplit(root, sessionId) ?? undefined;
  return { leafId: leaf.id, split, index: split ? split.children.indexOf(leaf) : 0 };
}

/** Undoes removeLeaf, also after other changes. Null when the place is gone. */
export function restoreLeaf(root: PaneNode | null, place: PanePlace, session: Session): PaneNode | null {
  const leaf: LeafNode = { id: place.leafId, type: "leaf", session };
  if (!root) return leaf;
  const { split, index } = place;
  if (!split) return null;
  const size = split.sizes[index];

  const parent = findNode(root, split.id);
  if (parent?.type === "split") {
    const before = new Set(split.children.slice(0, index).flatMap(collectLeaves).map((l) => l.id));
    const holdsBefore = parent.children.map((c) => collectLeaves(c).some((l) => before.has(l.id)));
    const at = holdsBefore.lastIndexOf(true) + 1;
    const children = insertAt<PaneNode>(parent.children, at, leaf);
    const sizes = insertAt(parent.sizes.map((s) => s * (1 - size)), at, size);
    return replaceNode(root, parent.id, { ...parent, children, sizes });
  }

  // A split left with one child is replaced by that child.
  const siblingIndex = split.children.findIndex((c, i) => i !== index && findNode(root, c.id));
  if (siblingIndex === -1) return null;
  const sibling = findNode(root, split.children[siblingIndex].id)!;
  const first = index < siblingIndex;
  return replaceNode(root, sibling.id, {
    ...split,
    children: first ? [leaf, sibling] : [sibling, leaf],
    sizes: first ? [size, 1 - size] : [1 - size, size],
  });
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

// Wraps the entire current root (whatever pane or split tree already exists)
// and a new leaf for `newSession` in one split, sized [1 - newSize, newSize].
// Unlike splitLeaf, this always targets the workspace root, not a focused leaf.
export function appendRootSplit(
  root: PaneNode | null,
  direction: SplitDirection,
  newSession: Session,
  newSize: number,
): PaneNode {
  const newLeaf = makeLeaf(newSession);
  if (!root) return newLeaf;
  return {
    id: crypto.randomUUID(),
    type: "split",
    direction,
    children: [root, newLeaf],
    sizes: [1 - newSize, newSize],
  };
}

// Rebuilds the tree into a balanced grid — rows stacked vertically, each row
// a horizontal split of up to `cols` leaves, all evenly sized — a trailing
// row with fewer leaves stretches them across the full width. Reuses the
// existing leaf nodes (same id/session) so no pane remounts, just moves.
export function reorganizeLayout(root: PaneNode | null): PaneNode | null {
  const leaves = collectLeaves(root);
  if (leaves.length <= 1) return root;

  const cols = Math.ceil(Math.sqrt(leaves.length));
  const rowLeaves: LeafNode[][] = [];
  for (let i = 0; i < leaves.length; i += cols) {
    rowLeaves.push(leaves.slice(i, i + cols));
  }

  const rows: PaneNode[] = rowLeaves.map((row) =>
    row.length === 1
      ? row[0]
      : { id: crypto.randomUUID(), type: "split", direction: "horizontal", children: row, sizes: equalSizes(row.length) },
  );

  return rows.length === 1
    ? rows[0]
    : { id: crypto.randomUUID(), type: "split", direction: "vertical", children: rows, sizes: equalSizes(rows.length) };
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
