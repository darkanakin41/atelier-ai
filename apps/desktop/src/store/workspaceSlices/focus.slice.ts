import type { StoreApi } from "zustand";
import { collectLeaves } from "@/lib/paneTree";
import type { State } from "./state";
import { collectBlockedQueue } from "./state";

// Shared cycling logic for focusNextBlockedSession/focusPreviousBlockedSession —
// when the active session isn't itself in the queue, "next" lands on the first
// entry and "previous" lands on the last one, mirroring how a cyclic list is
// entered from either end. Returns whether a blocked session was focused, so
// callers (the Ctrl+Enter/Ctrl+Shift+Enter shortcuts) can tell an empty queue,
// or the single-blocked-session case where the only entry is already focused
// (nothing to jump to), apart from a handled keystroke — and let it fall
// through instead of being silently swallowed.
function stepBlockedQueue(get: StoreApi<State>["getState"], direction: 1 | -1): boolean {
  const { workspaces, layouts, activeId } = get();
  const blocked = collectBlockedQueue(workspaces, layouts);
  if (blocked.length === 0) return false;
  const currentIdx = blocked.findIndex(
    (b) => b.workspaceId === activeId && b.sessionId === layouts[activeId ?? ""]?.activeSessionId,
  );
  const nextIdx =
    currentIdx === -1 ? (direction === 1 ? 0 : blocked.length - 1) : (currentIdx + direction + blocked.length) % blocked.length;
  if (nextIdx === currentIdx) return false;
  const target = blocked[nextIdx];
  get().open(target.workspaceId);
  get().focusSession(target.workspaceId, target.sessionId);
  return true;
}

export function createFocusSlice(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
): Pick<
  State,
  | "attachHoverPtyId"
  | "setAttachHoverTarget"
  | "focusAdjacentPane"
  | "focusNextBlockedSession"
  | "focusPreviousBlockedSession"
  | "jumpToSession"
> {
  return {
    attachHoverPtyId: null,
    setAttachHoverTarget: (ptyId) => set({ attachHoverPtyId: ptyId }),

    focusAdjacentPane: (direction) => {
      const { activeId, layouts } = get();
      if (!activeId) return;
      const layout = layouts[activeId];
      if (!layout || !layout.root) return;
      const leaves = collectLeaves(layout.root);
      if (leaves.length < 2) return;
      const currentIdx = leaves.findIndex((l) => l.session.sessionId === layout.activeSessionId);
      if (currentIdx === -1) return;
      // Navigation uses linear leaf order, not spatial geometry.
      // "up"/"left" = previous leaf; "down"/"right" = next leaf.
      const delta = direction === "left" || direction === "up" ? -1 : 1;
      const nextIdx = currentIdx + delta;
      if (nextIdx < 0 || nextIdx >= leaves.length) return;
      get().focusSession(activeId, leaves[nextIdx].session.sessionId);
    },

    focusNextBlockedSession: () => stepBlockedQueue(get, 1),

    focusPreviousBlockedSession: () => stepBlockedQueue(get, -1),

    jumpToSession: (workspaceId, sessionId) => {
      get().open(workspaceId);
      get().focusSession(workspaceId, sessionId);
    },
  };
}
