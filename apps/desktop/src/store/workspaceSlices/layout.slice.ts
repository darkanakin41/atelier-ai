import type { StoreApi } from "zustand";
import type { PaneNode, WorkspaceLayout } from "@/lib/workspaceTypes";
import { dropLeaf, resizeChild, reorganizeLayout as reorganizePaneTree } from "@/lib/paneTree";
import { findAncestorSplit } from "@/lib/resizeMode";
import type { State } from "./state";
import { schedulePersist, persistSessions } from "./state";

// A pane can't be dragged smaller than this — keeps a terminal usable.
const MIN_PANE_PX = 120;
// Keyboard resize: 5% step per key, 10% minimum. Intentionally a separate constant
// from MIN_PANE_PX — keyboard resize operates on fractions without container-px context.
const KEYBOARD_STEP_FRACTION = 0.05;
const KEYBOARD_MIN_FRACTION = 0.1;

// Structural equality ignoring split ids: reorganizePaneTree always allocates
// fresh ids for the splits it builds, so referential equality can never tell us
// the layout was already a canonical grid. Leaves are reused as-is by that
// function, hence compared by identity.
// Sizes are compared with a tolerance, not exactly: persisted sizes come back
// through normalize()'s division (lib/paneSizes.ts), which can land an epsilon
// away from the freshly-computed equalSizes() value reorganizePaneTree builds.
const SIZE_EPSILON = 1e-9;

function samePaneShape(a: PaneNode | null, b: PaneNode | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "leaf" || b.type === "leaf") return false;
  return (
    a.direction === b.direction &&
    a.children.length === b.children.length &&
    a.sizes.length === b.sizes.length &&
    a.sizes.every((size, i) => Math.abs(size - b.sizes[i]) < SIZE_EPSILON) &&
    a.children.every((child, i) => samePaneShape(child, b.children[i]))
  );
}

export function createLayoutSlice(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
): Pick<State, "dropSession" | "resizePane" | "stepResize" | "reorganizeLayout"> {
  return {
    dropSession: (workspaceId, sourceId, targetId, zone) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = dropLeaf(layout.root, sourceId, targetId, zone);
        if (root === layout.root) return s;
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
        return { layouts: nextLayouts };
      });
      if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
    },

    resizePane: (workspaceId, splitId, index, deltaPx, containerPx) => {
      if (containerPx <= 0) return;
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = resizeChild(layout.root, splitId, index, deltaPx / containerPx, MIN_PANE_PX / containerPx);
        if (root === layout.root) return s;
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
        return { layouts: nextLayouts };
      });
      if (nextLayouts) schedulePersist(get);
    },

    reorganizeLayout: (workspaceId) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout?.root) return s;
        const root = reorganizePaneTree(layout.root);
        if (samePaneShape(root, layout.root)) return s;
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
        return { layouts: nextLayouts };
      });
      if (nextLayouts) schedulePersist(get);
    },

    stepResize: (workspaceId, sessionId, axis, direction) => {
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout?.root) return s;
        const info = findAncestorSplit(layout.root, sessionId, axis);
        if (!info) return s;
        const { splitId, childIndex, childCount } = info;
        const isLast = childIndex === childCount - 1;
        const handleIndex = isLast ? childIndex - 1 : childIndex;
        const delta = isLast
          ? -direction * KEYBOARD_STEP_FRACTION
          : direction * KEYBOARD_STEP_FRACTION;
        const root = resizeChild(layout.root, splitId, handleIndex, delta, KEYBOARD_MIN_FRACTION);
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
      schedulePersist(get);
    },
  };
}
