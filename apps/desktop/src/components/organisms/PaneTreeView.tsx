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
