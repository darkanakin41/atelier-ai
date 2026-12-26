import { create } from "zustand";
import { toast } from "sonner";
import type { AgentId } from "@/lib/agents";
import type { PanePlace } from "@/lib/paneTree";
import { scrollbackIdsOf, type RestorableLayout } from "@/lib/sessionRestore";
import { clearScrollback } from "./workspaceSlices/state";

export type ClosedPane = {
  /** The session id it had. A reopened pane gets a new one. */
  id: string;
  workspaceId: string;
  label: string;
  /** Unset for a terminal. */
  agentId?: AgentId;
  closedAt: number;
  blueprint: RestorableLayout;
  place: PanePlace;
};

/** How a reopened agent starts: without `claudeSessionStarted`, in a new conversation. */
export type ReopenedConversation = { claudeSessionId?: string; claudeSessionStarted?: true };

export const CLOSED_PANES_LIMIT = 10;

export function closedPaneToastId(id: string): string {
  return `closed-pane:${id}`;
}

type State = {
  /** The last closed first. In memory only. */
  panes: ClosedPane[];
  add: (pane: ClosedPane) => void;
  /** Removes the pane from the list for the caller, who then owns its saved output. */
  take: (id: string) => ClosedPane | undefined;
  dropWorkspace: (workspaceId: string) => void;
};

export function discardClosedPane(pane: ClosedPane) {
  toast.dismiss(closedPaneToastId(pane.id));
  scrollbackIdsOf(pane.blueprint).forEach(clearScrollback);
}

export const useClosedPanes = create<State>((set, get) => ({
  panes: [],

  add: (pane) => {
    const all = [pane, ...get().panes];
    all.slice(CLOSED_PANES_LIMIT).forEach(discardClosedPane);
    set({ panes: all.slice(0, CLOSED_PANES_LIMIT) });
  },

  take: (id) => {
    const pane = get().panes.find((p) => p.id === id);
    if (!pane) return undefined;
    toast.dismiss(closedPaneToastId(id));
    set({ panes: get().panes.filter((p) => p !== pane) });
    return pane;
  },

  dropWorkspace: (workspaceId) => {
    const dropped = get().panes.filter((p) => p.workspaceId === workspaceId);
    if (dropped.length === 0) return;
    dropped.forEach(discardClosedPane);
    set({ panes: get().panes.filter((p) => p.workspaceId !== workspaceId) });
  },
}));
