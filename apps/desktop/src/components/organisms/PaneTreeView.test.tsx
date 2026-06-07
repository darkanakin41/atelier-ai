import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { LeafNode, SplitNode, PaneNode } from "@/lib/workspaceTypes";

// The store is used by PaneTreeView for resizePane; stub it.
const resizePane = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (selector: (s: { resizePane: () => void }) => unknown) => selector({ resizePane }),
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
  beforeEach(() => {
    resizePane.mockClear();
  });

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

  it("routes a horizontal split drag to resizePane with the container width", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const { container } = render(
      <PaneTreeView node={tree} workspaceId="ws1" renderLeaf={makeRenderLeaf(vi.fn())} />,
    );
    const splitEl = container.querySelector(".flex-row") as HTMLDivElement;
    Object.defineProperty(splitEl, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(splitEl, "clientHeight", { value: 600, configurable: true });

    const handle = screen.getByRole("separator");
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 130, clientY: 100 });

    expect(resizePane).toHaveBeenCalledWith("ws1", "s1", 0, 30, 800);
  });

  it("routes a vertical split drag to resizePane with the container height", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "vertical",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const { container } = render(
      <PaneTreeView node={tree} workspaceId="ws1" renderLeaf={makeRenderLeaf(vi.fn())} />,
    );
    const splitEl = container.querySelector(".flex-col") as HTMLDivElement;
    Object.defineProperty(splitEl, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(splitEl, "clientHeight", { value: 600, configurable: true });

    const handle = screen.getByRole("separator");
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 145 });

    expect(resizePane).toHaveBeenCalledWith("ws1", "s1", 0, 45, 600);
  });
});
