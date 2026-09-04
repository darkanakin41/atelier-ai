import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { countByStatus } from "@/lib/sessionStatus";
import { sessionLabel } from "@/lib/sessionLabel";
import { collectLeaves } from "@/lib/paneTree";
import { ptyIdFor } from "@/lib/workspaceTypes";
import type { State } from "./workspaceSlices/state";
import { createWorkspaceSlice } from "./workspaceSlices/workspace.slice";
import { createSessionSlice } from "./workspaceSlices/session.slice";
import { createLayoutSlice } from "./workspaceSlices/layout.slice";
import { createFocusSlice } from "./workspaceSlices/focus.slice";
import { createUiSlice } from "./workspaceSlices/ui.slice";

export type {
  StepResizeFn,
  Session,
  SplitDirection,
  WorkspaceLayout,
  DropZone,
  Workspace,
  WorkspaceSnapshot,
} from "./workspaceSlices/state";
export { TERMINAL_PANE_KINDS, findOrCreateProjectByFolder, collectSessionIds, collectBlockedQueue } from "./workspaceSlices/state";

export const useWorkspaces = create<State>()(subscribeWithSelector((set, get) => ({
  ...createWorkspaceSlice(set, get),
  ...createSessionSlice(set, get),
  ...createLayoutSlice(set, get),
  ...createFocusSlice(set, get),
  ...createUiSlice(set, get),
})));

export const useActiveWorkspace = () =>
  useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId));

export const useActiveLayout = () =>
  useWorkspaces((s) => (s.activeId ? s.layouts[s.activeId] : undefined));

// The last-focused terminal-kind pane for a given workspace (see
// TERMINAL_PANE_KINDS/trackTerminalFocus) — undefined if none has been
// focused yet, or the tracked pane was closed with no live fallback.
// Returns the raw string | undefined from state, never a new literal, so
// it's stable across renders per the project's Zustand selector convention.
export const useLastFocusedTerminalPane = (workspaceId: string) =>
  useWorkspaces((s) => s.lastFocusedTerminalPane[workspaceId]);

// The display label (same convention as SessionPane's tab label — a custom
// name, or the kind/index default) of the last-focused terminal pane, so
// UI routing feedback to it (grab-mode Attach, #328) can name its actual
// destination instead of a raw, invisible pty id.
export const useLastFocusedTerminalPaneLabel = (workspaceId: string): string | undefined =>
  useWorkspaces((s) => {
    const ptyId = s.lastFocusedTerminalPane[workspaceId];
    if (!ptyId) return undefined;
    const leaves = collectLeaves(s.layouts[workspaceId]?.root ?? null);
    const index = leaves.findIndex((l) => ptyIdFor(l.session) === ptyId);
    if (index === -1) return undefined;
    return sessionLabel(leaves[index].session, index);
  });

// Global "needs a human" count — sums blocked sessions (leaves in the pane
// tree, not workspaces) across every open workspace. Single source of truth
// for the header chip, StatusBar chip, and (via Sidebar/WorkspaceRow) the
// per-workspace badge, so they can't disagree with each other.
export const useBlockedSessionCount = () =>
  useWorkspaces((s) =>
    Object.values(s.layouts).reduce(
      (sum, layout) => sum + countByStatus(collectLeaves(layout.root).map((l) => l.session), "blocked"),
      0,
    ),
  );
