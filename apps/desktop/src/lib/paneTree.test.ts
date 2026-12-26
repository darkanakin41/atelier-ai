import { describe, it, expect } from "vitest";
import type { LeafNode, PaneNode, SplitNode, Session } from "@/lib/workspaceTypes";
import { makeLeaf, collectLeaves, findLeaf, findLeafByPtyId, findSessionByPtyId, findInputTarget, findAgentTarget, replaceSession, splitLeaf, removeLeaf, dropLeaf, resizeChild, pruneKind, appendRootSplit, resolveActiveModel, reorganizeLayout, placeOf, restoreLeaf } from "@/lib/paneTree";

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

  it("findLeafByPtyId resolves a ptyId to its owning workspace/session across every layout", () => {
    const layouts = {
      w1: { root: split("horizontal", [leaf("a"), leaf("b")]), activeSessionId: "a" },
      w2: { root: leaf("c"), activeSessionId: "c" },
    };
    expect(findLeafByPtyId(layouts, "b:0")).toEqual({ workspaceId: "w1", sessionId: "b" });
    expect(findLeafByPtyId(layouts, "c:0")).toEqual({ workspaceId: "w2", sessionId: "c" });
  });

  it("findLeafByPtyId matches on epoch, not just sessionId", () => {
    const bumped: Session = { ...session("a"), epoch: 2 };
    const layouts = { w1: { root: makeLeaf(bumped), activeSessionId: "a" } };
    expect(findLeafByPtyId(layouts, "a:0")).toBeUndefined();
    expect(findLeafByPtyId(layouts, "a:2")).toEqual({ workspaceId: "w1", sessionId: "a" });
  });

  it("findLeafByPtyId returns undefined for an unknown id or empty layouts", () => {
    expect(findLeafByPtyId({}, "a:0")).toBeUndefined();
    const layouts = { w1: { root: leaf("a"), activeSessionId: "a" } };
    expect(findLeafByPtyId(layouts, "zzz:0")).toBeUndefined();
  });

  it("findSessionByPtyId resolves a ptyId, epoch included, across every layout", () => {
    const reset = { ...session("b"), epoch: 1 };
    const layouts = {
      w1: { root: leaf("a"), activeSessionId: "a" },
      w2: { root: split("horizontal", [leaf("c"), makeLeaf(reset)]), activeSessionId: "c" },
    };
    expect(findSessionByPtyId(layouts, "b:1")).toBe(reset);
    expect(findSessionByPtyId(layouts, "b:0")).toBeUndefined();
    expect(findSessionByPtyId({}, "a:0")).toBeUndefined();
  });

  it("findInputTarget prefers the last-focused session, and only among the accepted ones", () => {
    const root = split("horizontal", [makeLeaf(session("f", "file")), makeLeaf(session("t", "terminal")), leaf("a")]);
    const layout = { root, activeSessionId: "f" };
    const hasPty = (s: Session) => s.kind !== "file";
    expect(findInputTarget(layout, "a:0", hasPty)?.sessionId).toBe("a");
    expect(findInputTarget(layout, "f:0", hasPty)?.sessionId).toBe("t");
    expect(findInputTarget(layout, undefined, hasPty)?.sessionId).toBe("t");
    expect(findInputTarget(layout, "a:0", () => false)).toBeUndefined();
    expect(findInputTarget(undefined, "a:0", hasPty)).toBeUndefined();
  });

  describe("findAgentTarget", () => {
    const pane = (id: string, over: Partial<Session> = {}) => makeLeaf({ ...session(id), ...over });
    const layout = (...leaves: LeafNode[]) => ({ root: split("horizontal", leaves), activeSessionId: "" });

    it("prefers the last-focused pane when it is an agent", () => {
      expect(findAgentTarget(layout(pane("a"), pane("b")), "b:0")).toEqual({ sessionId: "b", epoch: undefined, label: "#02" });
    });

    it("falls back to a live agent when a shell or an exited agent was focused last", () => {
      const l = layout(pane("t", { kind: "terminal" }), pane("x", { status: "exited" }), pane("a", { name: "api", epoch: 1 }));
      const target = { sessionId: "a", epoch: 1, label: "api" };
      expect(findAgentTarget(l, "t:0")).toEqual(target);
      expect(findAgentTarget(l, "x:0")).toEqual(target);
      expect(findAgentTarget(l, undefined)).toEqual(target);
    });

    it("returns undefined when no agent is running", () => {
      expect(findAgentTarget(layout(pane("t", { kind: "terminal" }), pane("s", { kind: "script" })), "t:0")).toBeUndefined();
      expect(findAgentTarget(undefined, undefined)).toBeUndefined();
    });
  });

  it("resolveActiveModel returns undefined when there's no layout", () => {
    expect(resolveActiveModel(undefined, "opus")).toBeUndefined();
  });

  it("resolveActiveModel prefers the focused pane's own launch override", () => {
    const withModel = { ...session("a"), launchOptions: { model: "sonnet" } };
    const layout = { root: makeLeaf(withModel), activeSessionId: "a" };
    expect(resolveActiveModel(layout, "opus")).toBe("sonnet");
  });

  it("resolveActiveModel falls back to the workspace default when the focused pane has no launchOptions.model", () => {
    const tree = split("horizontal", [leaf("a"), leaf("b")]);
    const layout = { root: tree, activeSessionId: "a" };
    expect(resolveActiveModel(layout, "opus")).toBe("opus");
  });

  it("resolveActiveModel returns undefined when neither the pane nor the workspace has a model", () => {
    const layout = { root: leaf("a"), activeSessionId: "a" };
    expect(resolveActiveModel(layout, undefined)).toBeUndefined();
  });

  it("resolveActiveModel falls back to the workspace default when no leaf matches activeSessionId", () => {
    const layout = { root: leaf("a"), activeSessionId: "zzz" };
    expect(resolveActiveModel(layout, "opus")).toBe("opus");
  });

  it("resolveActiveModel keeps an explicit empty-string model (\"no model\", #507) instead of falling back to the workspace default", () => {
    const cleared = { ...session("a"), launchOptions: { model: "" } };
    const layout = { root: makeLeaf(cleared), activeSessionId: "a" };
    expect(resolveActiveModel(layout, "opus")).toBe("");
  });

  it("replaceSession immutably updates one leaf", () => {
    const tree = split("horizontal", [leaf("a"), leaf("b")]);
    const next = replaceSession(tree, "a", (s) => ({ ...s, name: "renamed" }));
    expect(findLeaf(next, "a")?.session.name).toBe("renamed");
    expect(findLeaf(next, "b")?.session.name).toBeUndefined();
    expect(next).not.toBe(tree);
    expect(findLeaf(tree, "a")?.session.name).toBeUndefined(); // original untouched
  });

  it("replaceSession on a bare leaf root returns the updated leaf", () => {
    const root = leaf("a");
    const next = replaceSession(root, "a", (s) => ({ ...s, name: "updated" })) as LeafNode;
    expect(next.type).toBe("leaf");
    expect(next.session.name).toBe("updated");
    expect(next).not.toBe(root);
  });

  it("replaceSession returns the same root reference when fn is a no-op", () => {
    const tree = split("horizontal", [leaf("a"), leaf("b")]);
    const next = replaceSession(tree, "a", (s) => s);
    expect(next).toBe(tree);
  });

  it("replaceSession returns the same bare leaf root when fn is a no-op", () => {
    const root = leaf("a");
    const next = replaceSession(root, "a", (s) => s);
    expect(next).toBe(root);
  });

  it("replaceSession preserves nested sibling references when the matched leaf's fn is a no-op", () => {
    const inner = split("vertical", [leaf("b"), leaf("c")]);
    const tree = split("horizontal", [leaf("a"), inner]);
    const next = replaceSession(tree, "b", (s) => s) as SplitNode;
    expect(next).toBe(tree);
    expect(next.children[1]).toBe(inner);
  });
});

describe("splitLeaf", () => {
  it("wraps a root leaf in a new split (opposite/new direction)", () => {
    const root = leaf("a");
    const next = splitLeaf(root, "a", "horizontal", session("b"));
    expect(next.type).toBe("split");
    const s = next as SplitNode;
    expect(s.direction).toBe("horizontal");
    expect(s.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "b"]);
    expect(s.sizes).toEqual([0.5, 0.5]);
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

  it("inserts as a sibling when target is nested two levels deep and direction matches parent", () => {
    // root = horizontal [inner=vertical[a,b], c]
    const inner = split("vertical", [leaf("a"), leaf("b")]);
    const root = split("horizontal", [inner, leaf("c")]);
    // split "b" vertically (same as inner's direction) → inserts next to b inside inner
    const next = splitLeaf(root, "b", "vertical", session("d")) as SplitNode;
    expect(next.direction).toBe("horizontal");
    const newInner = next.children[0] as SplitNode;
    expect(newInner.type).toBe("split");
    expect(newInner.direction).toBe("vertical");
    expect(newInner.children.map((c) => (c as LeafNode).session.sessionId)).toEqual(["a", "b", "d"]);
    expect((next.children[1] as LeafNode).session.sessionId).toBe("c");
  });
});

describe("restoreLeaf", () => {
  const reopened = session("new");
  const tree: SplitNode = {
    ...split("horizontal", [leaf("a"), { ...split("vertical", [leaf("b"), leaf("c"), leaf("d")]), sizes: [0.5, 0.3, 0.2] }]),
    sizes: [0.6, 0.4],
  };
  // The tree with the reopened session in place of the closed one.
  const expected = (id: string) => replaceSession(tree, id, () => reopened);
  const close = (id: string, from: PaneNode | null = tree) => ({ place: placeOf(from!, id)!, root: removeLeaf(from!, id) });
  const rounded = (node: PaneNode | null): PaneNode | null =>
    node?.type === "split"
      ? { ...node, sizes: node.sizes.map((s) => +s.toFixed(6)), children: node.children.map((c) => rounded(c)!) }
      : node;

  it.each(["a", "b", "c", "d"])("undoes the close of %s", (id) => {
    const { place, root } = close(id);
    expect(rounded(restoreLeaf(root, place, reopened))).toEqual(expected(id));
  });

  it("undoes closes in reverse order down to an empty workspace", () => {
    const [d, c, b, a] = ["d", "c", "b", "a"].reduce<ReturnType<typeof close>[]>(
      (done, id) => [...done, close(id, done.length ? done[done.length - 1].root : tree)], []);
    expect(a.root).toBeNull();
    const root = [[a, "a"], [b, "b"], [c, "c"], [d, "d"]].reduce<PaneNode | null>(
      (r, [closed, id]) => restoreLeaf(r, (closed as typeof a).place, session(id as string)), null);
    expect(rounded(root)).toEqual(tree);
  });

  it("keeps the order when a neighbour was closed after it", () => {
    const { place, root } = close("c");
    const restored = restoreLeaf(removeLeaf(root!, "b"), place, reopened);
    expect(collectLeaves(restored).map((l) => l.session.sessionId)).toEqual(["a", "new", "d"]);
  });

  it("gives up when nothing that was beside it is left", () => {
    expect(restoreLeaf(leaf("other"), close("a").place, reopened)).toBeNull();
  });
});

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

  it("resizes the root split directly when splitId matches root id", () => {
    const root = { ...split("horizontal", [leaf("a"), leaf("b")]), sizes: [0.5, 0.5] };
    const next = resizeChild(root, root.id, 0, 0.2, 0.05) as SplitNode;
    expect(next.sizes[0]).toBeCloseTo(0.7);
    expect(next.sizes[1]).toBeCloseTo(0.3);
  });
});

describe("pruneKind", () => {
  it("returns null when the whole tree is the pruned kind", () => {
    const root = makeLeaf({ sessionId: "a", kind: "script", status: "working" });
    expect(pruneKind(root, "script")).toBeNull();
  });

  it("removes only leaves of the given kind from a split", () => {
    const a = makeLeaf({ sessionId: "a", kind: "agent", status: "working" });
    const b = makeLeaf({ sessionId: "b", kind: "script", status: "working" });
    const split = { id: "split-1", type: "split" as const, direction: "horizontal" as const, children: [a, b], sizes: [0.5, 0.5] };

    const result = pruneKind(split, "script");

    expect(result).toEqual(a);
  });

  it("returns null for a null root", () => {
    expect(pruneKind(null, "script")).toBeNull();
  });

  it("leaves a tree with no matching kind unchanged", () => {
    const a = makeLeaf({ sessionId: "a", kind: "agent", status: "working" });
    expect(pruneKind(a, "script")).toEqual(a);
  });

  it("re-normalizes remaining sizes to sum to 1 after pruning multiple children", () => {
    const a = makeLeaf({ sessionId: "a", kind: "agent", status: "working" });
    const b = makeLeaf({ sessionId: "b", kind: "script", status: "working" });
    const c = makeLeaf({ sessionId: "c", kind: "agent", status: "working" });
    const split3 = {
      id: "split-3",
      type: "split" as const,
      direction: "horizontal" as const,
      children: [a, b, c],
      sizes: [0.2, 0.3, 0.5],
    };

    const result = pruneKind(split3, "script") as SplitNode;

    expect(result.children.map((child) => (child as LeafNode).session.sessionId)).toEqual(["a", "c"]);
    expect(result.sizes.reduce((sum, s) => sum + s, 0)).toBeCloseTo(1);
    expect(result.sizes[0]).toBeCloseTo(0.2 / 0.7);
    expect(result.sizes[1]).toBeCloseTo(0.5 / 0.7);
  });
});

describe("appendRootSplit", () => {
  it("returns just the new leaf when root is null", () => {
    const s = session("new");
    const result = appendRootSplit(null, "vertical", s, 0.3);
    expect(result.type).toBe("leaf");
    expect((result as LeafNode).session).toBe(s);
  });

  it("wraps an existing single leaf and the new leaf in a split, sized [1 - newSize, newSize]", () => {
    const existing = leaf("a");
    const s = session("new");
    const result = appendRootSplit(existing, "vertical", s, 0.3) as SplitNode;
    expect(result.type).toBe("split");
    expect(result.direction).toBe("vertical");
    expect(result.children).toEqual([existing, expect.objectContaining({ type: "leaf", session: s })]);
    expect(result.sizes).toEqual([0.7, 0.3]);
  });

  it("wraps an existing split tree whole, without touching its internal children", () => {
    const existingSplit = split("horizontal", [leaf("a"), leaf("b")]);
    const s = session("new");
    const result = appendRootSplit(existingSplit, "vertical", s, 0.25) as SplitNode;
    expect(result.direction).toBe("vertical");
    expect(result.children[0]).toBe(existingSplit);
    expect(result.sizes).toEqual([0.75, 0.25]);
  });
});

describe("reorganizeLayout", () => {
  it("returns null unchanged", () => {
    expect(reorganizeLayout(null)).toBeNull();
  });

  it("leaves a single leaf as-is", () => {
    const l = leaf("a");
    expect(reorganizeLayout(l)).toBe(l);
  });

  it("collapses any tree of 2 leaves into one even horizontal row", () => {
    const a = leaf("a");
    const b = leaf("b");
    const tree = split("vertical", [split("horizontal", [a]), b]);
    const result = reorganizeLayout(tree);
    expect(result).not.toBeNull();
    if (result?.type !== "split") throw new Error("expected split");
    expect(result.direction).toBe("horizontal");
    expect(result.children).toEqual([a, b]);
    expect(result.sizes).toEqual([0.5, 0.5]);
  });

  it("arranges 4 leaves into a 2x2 grid, reusing leaf identities", () => {
    const leaves = ["a", "b", "c", "d"].map(leaf);
    const tree = split("horizontal", leaves);
    const result = reorganizeLayout(tree);
    if (result?.type !== "split") throw new Error("expected split");
    expect(result.direction).toBe("vertical");
    expect(result.children).toHaveLength(2);
    expect(result.sizes).toEqual([0.5, 0.5]);
    const rows = result.children as SplitNode[];
    expect(rows[0].direction).toBe("horizontal");
    expect(rows[0].children).toEqual([leaves[0], leaves[1]]);
    expect(rows[1].children).toEqual([leaves[2], leaves[3]]);
  });

  it("puts a leftover leaf alone on the last row", () => {
    const leaves = ["a", "b", "c"].map(leaf);
    const tree = split("horizontal", leaves);
    const result = reorganizeLayout(tree);
    if (result?.type !== "split") throw new Error("expected split");
    // cols = ceil(sqrt(3)) = 2 -> rows [a,b], [c]
    const rows = result.children;
    expect(rows[0]).not.toBe(leaves[2]);
    expect((rows[0] as SplitNode).children).toEqual([leaves[0], leaves[1]]);
    expect(rows[1]).toBe(leaves[2]);
  });

  it("preserves every original leaf exactly once", () => {
    const leaves = ["a", "b", "c", "d", "e"].map(leaf);
    const tree = split("vertical", [leaves[0], split("horizontal", leaves.slice(1))]);
    const result = reorganizeLayout(tree);
    expect(collectLeaves(result).map((l) => l.session.sessionId).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });
});
