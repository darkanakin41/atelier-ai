import { useMemo, useRef, type ReactNode, type CSSProperties } from "react";
import type { PaneNode, LeafNode } from "@/lib/workspaceTypes";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { useWorkspaces } from "@/store/workspaces";
import { computeLayout, spanToCss, spanToPx, type Rect } from "@/lib/paneLayout";

type Props = {
  node: PaneNode;
  workspaceId: string;
  // Fullscreen is expressed as geometry (the pane's wrapper stays mounted)
  // rather than a reparent, so its PTY survives.
  fullscreenId?: string;
  renderLeaf: (leaf: LeafNode) => ReactNode;
};

function rectStyle(rect: Rect): CSSProperties {
  return {
    left: spanToCss(rect.left),
    top: spanToCss(rect.top),
    width: spanToCss(rect.width),
    height: spanToCss(rect.height),
  };
}

const FULL_STYLE: CSSProperties = { left: 0, top: 0, width: "100%", height: "100%" };

// Each pane keeps a stable position in the React tree across splits and collapses
// (a flat sibling keyed by sessionId), so React never unmounts a live terminal —
// which previously remounted it and restarted its PTY.
export function PaneTreeView({ node, workspaceId, fullscreenId, renderLeaf }: Props) {
  const resizePane = useWorkspaces((s) => s.resizePane);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { cells, handles } = useMemo(() => computeLayout(node), [node]);
  const fullscreen =
    fullscreenId !== undefined && cells.some((c) => c.leaf.session.sessionId === fullscreenId);

  return (
    <div ref={containerRef} className="relative min-h-0 min-w-0 flex-1">
      {cells.map(({ leaf, rect }) => (
        <div
          key={leaf.session.sessionId}
          className="absolute flex min-h-0 min-w-0 flex-col"
          style={leaf.session.sessionId === fullscreenId ? FULL_STYLE : rectStyle(rect)}
        >
          {renderLeaf(leaf)}
        </div>
      ))}
      {!fullscreen &&
        handles.map((h) => (
          <div
            key={`${h.splitId}:${h.index}`}
            className="absolute z-10 flex items-center justify-center"
            style={rectStyle(h.rect)}
          >
            <ResizeHandle
              label="Resize panes"
              orientation={h.orientation}
              onResize={(delta) => {
                const el = containerRef.current;
                if (!el) return;
                const containerPx = spanToPx(
                  h.availSpan,
                  h.axis === "horizontal" ? el.clientWidth : el.clientHeight,
                );
                resizePane(workspaceId, h.splitId, h.index, delta, containerPx);
              }}
            />
          </div>
        ))}
    </div>
  );
}
