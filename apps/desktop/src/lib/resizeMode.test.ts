import { describe, it, expect } from "vitest";
import { findAncestorSplit } from "@/lib/resizeMode";
import type { PaneNode, LeafNode, SplitNode } from "@/lib/workspaceTypes";

function leaf(sessionId: string): LeafNode {
  return {
    id: `node-${sessionId}`,
    type: "leaf",
    session: { sessionId, kind: "agent", status: "idle" },
  };
}

function hsplit(id: string, children: PaneNode[]): SplitNode {
  return { id, type: "split", direction: "horizontal", children, sizes: children.map(() => 1 / children.length) };
}

function vsplit(id: string, children: PaneNode[]): SplitNode {
  return { id, type: "split", direction: "vertical", children, sizes: children.map(() => 1 / children.length) };
}

describe("findAncestorSplit", () => {
  it("returns null for a single leaf", () => {
    expect(findAncestorSplit(leaf("a"), "a", "horizontal")).toBeNull();
  });

  it("returns null for an unknown sessionId", () => {
    const tree = hsplit("h1", [leaf("a"), leaf("b")]);
    expect(findAncestorSplit(tree, "z", "horizontal")).toBeNull();
  });

  it("finds horizontal split for first child", () => {
    const tree = hsplit("h1", [leaf("a"), leaf("b")]);
    expect(findAncestorSplit(tree, "a", "horizontal")).toEqual({ splitId: "h1", childIndex: 0, childCount: 2 });
  });

  it("finds horizontal split for second child", () => {
    const tree = hsplit("h1", [leaf("a"), leaf("b")]);
    expect(findAncestorSplit(tree, "b", "horizontal")).toEqual({ splitId: "h1", childIndex: 1, childCount: 2 });
  });

  it("returns null when session is in horizontal split but axis is vertical", () => {
    const tree = hsplit("h1", [leaf("a"), leaf("b")]);
    expect(findAncestorSplit(tree, "a", "vertical")).toBeNull();
  });

  it("returns null when session is in vertical split but axis is horizontal", () => {
    const tree = vsplit("v1", [leaf("a"), leaf("b")]);
    expect(findAncestorSplit(tree, "a", "horizontal")).toBeNull();
  });

  it("finds the innermost matching ancestor (horizontal inside vertical)", () => {
    // [a | b] stacked above c
    const inner = hsplit("h1", [leaf("a"), leaf("b")]);
    const outer = vsplit("v1", [inner, leaf("c")]);
    // "a" is in h1 (horizontal), so horizontal → h1
    expect(findAncestorSplit(outer, "a", "horizontal")).toEqual({ splitId: "h1", childIndex: 0, childCount: 2 });
    // vertical axis → v1
    expect(findAncestorSplit(outer, "a", "vertical")).toEqual({ splitId: "v1", childIndex: 0, childCount: 2 });
  });

  it("finds the innermost matching ancestor (vertical inside horizontal)", () => {
    // [a above b | c]
    const inner = vsplit("v1", [leaf("a"), leaf("b")]);
    const outer = hsplit("h1", [inner, leaf("c")]);
    expect(findAncestorSplit(outer, "a", "vertical")).toEqual({ splitId: "v1", childIndex: 0, childCount: 2 });
    expect(findAncestorSplit(outer, "a", "horizontal")).toEqual({ splitId: "h1", childIndex: 0, childCount: 2 });
  });

  it("handles a 3-child split at various positions", () => {
    const tree = hsplit("h1", [leaf("a"), leaf("b"), leaf("c")]);
    expect(findAncestorSplit(tree, "a", "horizontal")).toEqual({ splitId: "h1", childIndex: 0, childCount: 3 });
    expect(findAncestorSplit(tree, "b", "horizontal")).toEqual({ splitId: "h1", childIndex: 1, childCount: 3 });
    expect(findAncestorSplit(tree, "c", "horizontal")).toEqual({ splitId: "h1", childIndex: 2, childCount: 3 });
  });

  it("picks the deepest horizontal split when nested horizontally", () => {
    // [[a | b] | c] — two levels of horizontal splits
    const inner = hsplit("h-inner", [leaf("a"), leaf("b")]);
    const outer = hsplit("h-outer", [inner, leaf("c")]);
    // "a" should find h-inner (deepest), not h-outer
    expect(findAncestorSplit(outer, "a", "horizontal")).toEqual({ splitId: "h-inner", childIndex: 0, childCount: 2 });
  });
});
