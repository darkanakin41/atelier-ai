import type { DropZone } from "@/lib/workspaceTypes";

export type RectLike = { left: number; top: number; width: number; height: number };

// Splits a hovered pane into a 5-way target: the outer ~25% margin on each
// side maps to that edge, the inner ~50% is "center" (swap).
export function computeDropZone(overRect: RectLike, activeRect: RectLike): DropZone {
  const activeCenterX = activeRect.left + activeRect.width / 2;
  const activeCenterY = activeRect.top + activeRect.height / 2;
  const relX = overRect.width === 0 ? 0.5 : (activeCenterX - overRect.left) / overRect.width;
  const relY = overRect.height === 0 ? 0.5 : (activeCenterY - overRect.top) / overRect.height;
  const dx = relX - 0.5;
  const dy = relY - 0.5;
  if (Math.abs(dx) < 0.25 && Math.abs(dy) < 0.25) return "center";
  return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "top" : "bottom");
}
