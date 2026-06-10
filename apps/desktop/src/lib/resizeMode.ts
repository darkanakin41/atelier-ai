import type { PaneNode, SplitDirection } from "@/lib/workspaceTypes";

export type AncestorSplitInfo = {
  splitId: string;
  childIndex: number;
  childCount: number;
};

// Finds the innermost ancestor SplitNode with the given axis that contains the
// session. Returns the split's id, the index of the child branch that leads to
// the session, and the total number of children in that split.
export function findAncestorSplit(
  root: PaneNode,
  sessionId: string,
  axis: SplitDirection,
): AncestorSplitInfo | null {
  function recurse(node: PaneNode): AncestorSplitInfo | "found" | null {
    if (node.type === "leaf") {
      return node.session.sessionId === sessionId ? "found" : null;
    }
    for (let i = 0; i < node.children.length; i++) {
      const result = recurse(node.children[i]);
      if (result === "found") {
        if (node.direction === axis) {
          return { splitId: node.id, childIndex: i, childCount: node.children.length };
        }
        // Wrong axis: propagate "found" upward so a higher ancestor can match.
        return "found";
      }
      if (result !== null) {
        // An inner ancestor already matched — propagate it unchanged.
        return result;
      }
    }
    return null;
  }

  const result = recurse(root);
  if (!result || result === "found") return null;
  return result;
}
