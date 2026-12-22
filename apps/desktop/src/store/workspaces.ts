import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { countByStatus, type SessionStatus } from "@/lib/sessionStatus";
import { collectLeaves, findAgentTarget, findLeaf } from "@/lib/paneTree";
import type { State, WorkspaceLayout } from "./workspaceSlices/state";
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

// The focused pane's Claude account (a ClaudeProfile id) in the active workspace.
export const useActiveSessionAccountId = () =>
  useWorkspaces((s) => {
    const layout = s.activeId ? s.layouts[s.activeId] : undefined;
    return layout ? findLeaf(layout.root, layout.activeSessionId)?.session.launchOptions?.accountId : undefined;
  });

export const useAgentTarget = (workspaceId: string) =>
  useWorkspaces(useShallow((s) => findAgentTarget(s.layouts[workspaceId], s.lastFocusedTerminalPane[workspaceId])));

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

// Every session's live status, flattened across every workspace — #493:
// CommandPalette/NotificationCenter only need a session's status, not the
// rest of its pane-tree entry. Values are primitive strings, so useShallow's
// one-level comparison correctly ignores every other field ticking. Exported
// as a plain function too so non-reactive callers (isEventStale/isEventUnread
// and their tests) can build the same shape from a `layouts` snapshot.
export function sessionStatusMapOf(layouts: Record<string, WorkspaceLayout>): Record<string, SessionStatus> {
  const map: Record<string, SessionStatus> = {};
  for (const layout of Object.values(layouts)) {
    for (const leaf of collectLeaves(layout.root)) map[leaf.session.sessionId] = leaf.session.status;
  }
  return map;
}

export const useSessionStatusMap = () => useWorkspaces(useShallow((s) => sessionStatusMapOf(s.layouts)));

// Every session's live `unread` flag, flattened across every workspace —
// #493, the unread counterpart to sessionStatusMapOf/useSessionStatusMap, for
// NotificationCenter/useUnreadNotificationCount.
export function sessionUnreadMapOf(layouts: Record<string, WorkspaceLayout>): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const layout of Object.values(layouts)) {
    for (const leaf of collectLeaves(layout.root)) map[leaf.session.sessionId] = Boolean(leaf.session.unread);
  }
  return map;
}

export const useSessionUnreadMap = () => useWorkspaces(useShallow((s) => sessionUnreadMapOf(s.layouts)));

// The ids of workspaces that currently have a layout entry (i.e. have been
// opened this session) — #493: CommandPalette's `running` flag only needs
// this presence check, not the layout content itself.
export const useOpenWorkspaceIds = () => useWorkspaces(useShallow((s) => Object.keys(s.layouts)));
