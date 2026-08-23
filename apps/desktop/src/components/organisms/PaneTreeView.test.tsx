import { describe, it, expect, vi, beforeEach } from "vitest";
import { useEffect, useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import type { LeafNode, SplitNode, PaneNode } from "@/lib/workspaceTypes";

// The store is used by PaneTreeView for resizePane; stub it.
const resizePane = vi.hoisted(() => vi.fn());
vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (selector: (s: { resizePane: () => void }) => unknown) => selector({ resizePane }),
}));

// Spy on computeLayout while keeping the real geometry so layout-dependent
// assertions (calc() widths, etc.) still hold.
const computeLayoutSpy = vi.hoisted(() => vi.fn());
vi.mock("@/lib/paneLayout", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/paneLayout")>();
  return { ...actual, computeLayout: computeLayoutSpy.mockImplementation(actual.computeLayout) };
});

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
    computeLayoutSpy.mockClear();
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
    const root = container.firstElementChild as HTMLDivElement;
    Object.defineProperty(root, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(root, "clientHeight", { value: 600, configurable: true });

    const handle = screen.getByRole("separator");
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 130, clientY: 100 });

    // Denominator is the panes' shared space: container width minus the one gap.
    expect(resizePane).toHaveBeenCalledWith("ws1", "s1", 0, 30, 796);
  });

  it("routes a vertical split drag to resizePane with the container height", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "vertical",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const { container } = render(
      <PaneTreeView node={tree} workspaceId="ws1" renderLeaf={makeRenderLeaf(vi.fn())} />,
    );
    const root = container.firstElementChild as HTMLDivElement;
    Object.defineProperty(root, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(root, "clientHeight", { value: 600, configurable: true });

    const handle = screen.getByRole("separator");
    fireEvent.mouseDown(handle, { clientX: 100, clientY: 100 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 145 });

    // Denominator is the panes' shared space: container height minus the one gap.
    expect(resizePane).toHaveBeenCalledWith("ws1", "s1", 0, 45, 596);
  });

  it("gives the fullscreen pane a full-size wrapper and hides the handles", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    render(<PaneTreeView node={tree} workspaceId="ws1" fullscreenId="a" renderLeaf={makeRenderLeaf(vi.fn())} />);

    expect(screen.queryByRole("separator")).not.toBeInTheDocument();
    const fsWrapper = screen.getByTestId("pane-a").parentElement as HTMLElement;
    expect(fsWrapper.style.width).toBe("100%");
    expect(fsWrapper.style.height).toBe("100%");
    // The non-fullscreen sibling keeps its computed geometry.
    const sibling = screen.getByTestId("pane-b").parentElement as HTMLElement;
    expect(sibling.style.width).toContain("calc(");
  });

  // Regression: the handle's hit area (w-3/h-3, 12px) is wider than the gap
  // rect it's positioned in (PANE_GAP_PX, 4px). Without centering, the
  // overflow bleeds entirely into the neighbouring pane and steals its clicks.
  it("centers the oversized handle hitbox on the gap so overflow is symmetric", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    render(<PaneTreeView node={tree} workspaceId="ws1" renderLeaf={makeRenderLeaf(vi.fn())} />);
    const wrapper = screen.getByRole("separator").parentElement as HTMLElement;
    expect(wrapper.className).toContain("justify-center");
    expect(wrapper.className).toContain("items-center");
  });

  it("keeps handles when fullscreenId matches no leaf in the tree", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    render(<PaneTreeView node={tree} workspaceId="ws1" fullscreenId="ghost" renderLeaf={makeRenderLeaf(vi.fn())} />);
    expect(screen.getByRole("separator")).toBeInTheDocument();
  });

  // Regression: splitting or collapsing a pane must NOT remount the surviving
  // pane (a remount restarts its PTY). Each leaf keeps a stable React position
  // keyed by sessionId, so its subtree mounts exactly once.
  it("does not remount a surviving pane across split and collapse", () => {
    const mounts: Record<string, number> = {};
    function Probe({ id }: { id: string }) {
      useEffect(() => {
        mounts[id] = (mounts[id] ?? 0) + 1;
      }, [id]);
      return <div data-testid={`probe-${id}`} />;
    }
    const renderLeaf = (l: LeafNode) => <Probe id={l.session.sessionId} />;

    const split: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };

    // Start as a single pane, split to two, then collapse back to one.
    const { rerender } = render(
      <PaneTreeView node={leaf("a")} workspaceId="ws1" renderLeaf={renderLeaf} />,
    );
    rerender(<PaneTreeView node={split} workspaceId="ws1" renderLeaf={renderLeaf} />);
    rerender(<PaneTreeView node={leaf("a")} workspaceId="ws1" renderLeaf={renderLeaf} />);

    expect(mounts["a"]).toBe(1);
  });

  // Regression: computeLayout is memoized on `node`, so an unrelated state
  // change in the parent (e.g. fullscreenId toggling) must not recompute it.
  it("does not recompute layout when an unrelated prop changes but node stays the same", () => {
    const tree: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const renderLeaf = makeRenderLeaf(vi.fn());

    function Harness() {
      const [fullscreenId, setFullscreenId] = useState<string | undefined>(undefined);
      return (
        <>
          <button onClick={() => setFullscreenId("a")}>fullscreen</button>
          <PaneTreeView node={tree} workspaceId="ws1" fullscreenId={fullscreenId} renderLeaf={renderLeaf} />
        </>
      );
    }

    render(<Harness />);
    expect(computeLayoutSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("fullscreen"));
    expect(computeLayoutSpy).toHaveBeenCalledTimes(1);
  });

  it("recomputes layout when node changes", () => {
    const treeA = leaf("a");
    const treeB: SplitNode = {
      id: "s1", type: "split", direction: "horizontal",
      children: [leaf("a"), leaf("b")], sizes: [0.5, 0.5],
    };
    const { rerender } = render(
      <PaneTreeView node={treeA} workspaceId="ws1" renderLeaf={makeRenderLeaf(vi.fn())} />,
    );
    expect(computeLayoutSpy).toHaveBeenCalledTimes(1);

    rerender(<PaneTreeView node={treeB} workspaceId="ws1" renderLeaf={makeRenderLeaf(vi.fn())} />);
    expect(computeLayoutSpy).toHaveBeenCalledTimes(2);
  });
});
