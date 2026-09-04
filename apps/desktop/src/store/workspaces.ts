import { create } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { useShallow } from "zustand/react/shallow";
import { countByStatus, type SessionStatus } from "@/lib/sessionStatus";
import { sessionLabel } from "@/lib/sessionLabel";
import { collectLeaves } from "@/lib/paneTree";
import { ptyIdFor } from "@/lib/workspaceTypes";
import { hasLiveAgentSessionsOnHost } from "@/lib/accountSwitchWarning";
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

// A per-workspace summary of its sessions' live status+name only (not the
// rest of the pane tree — splits, sizes, liveCwd, shellReady, unread, …) —
// #493: Dashboard's blocked/running/recent bands read exactly these two
// fields (collectBlockedRows also needs a blocked session's display name),
// but subscribing to the raw `layouts` tree re-rendered them on every
// unrelated field tick (a liveCwd update on every cwd change, a shellReady
// ping, …). Joined into one string per workspace (rather than an array) so
// useShallow's one-level comparison — itself unaffected by every other
// field — can tell an unrelated tick from a real transition without
// deep-comparing. IMPORTANT: any field a dashboardSections.ts collector
// reads must be folded in here too, or that collector's memo (keyed on this
// signature, not on `layouts` itself — see Dashboard.tsx) will go stale.
export const useWorkspaceStatusSignatures = () =>
  useWorkspaces(
    useShallow((s) => {
      const sig: Record<string, string> = {};
      for (const [workspaceId, layout] of Object.entries(s.layouts)) {
        sig[workspaceId] = collectLeaves(layout.root)
          .map((l) => `${l.session.status}:${l.session.name ?? ""}`)
          .join(",");
      }
      return sig;
    }),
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

// Whether any non-exited agent session is live on `hostKey` right now —
// #493: ManagedAccountsSection only needs this one boolean, not the raw
// layouts tree. A primitive return is its own equality check — no useShallow
// needed, Zustand's default Object.is skips the re-render when it hasn't
// flipped.
export const useHasLiveAgentSessionsOnHost = (hostKey: string) =>
  useWorkspaces((s) => hasLiveAgentSessionsOnHost(s.workspaces, s.layouts, hostKey));
