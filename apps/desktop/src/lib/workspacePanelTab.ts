import { useSettings } from "@/store/settings";

// App.tsx listens for this to open the panel as an overlay when the window is
// too narrow to dock it: un-collapsing alone shows nothing there.
export const PANEL_REVEAL_EVENT = "workspace-panel-reveal";
export type PanelRevealDetail = { workspaceId: string; tab: string };

type ReviewRequest = { workspaceId: string; panelWasHidden: boolean };
let reviewRequest: ReviewRequest | null = null;

// A review that covers the whole window only opens when asked for, so the panel
// has to tell a reveal of the changes from a workspace that is merely shown again.
export function takeReviewRequest(workspaceId: string): ReviewRequest | null {
  if (reviewRequest?.workspaceId !== workspaceId) return null;
  const request = reviewRequest;
  reviewRequest = null;
  return request;
}

// Un-collapses the workspace panel and jumps it straight to `tab`, in one
// atomic settings write. Used by every "reveal the panel already showing a
// specific tab" action (the preview/browser pane's Globe button, the
// dev-server-detected toast's "Open browser" action, the command palette's
// "Open browser pane" action, and App.tsx's own diff/files tab shortcuts).
//
// Writing panelActiveTabByWorkspace directly here — rather than bumping a
// separate "focus request" counter for WorkspacePanel to diff against a ref
// (the previewFocusRequest pattern this replaces, #403) — avoids a race:
// WorkspacePanel is conditionally mounted (only rendered while the panel
// isn't collapsed) and reads its active tab reactively off this same
// settings store on every render, including its very first one. A
// counter+ref approach breaks exactly there — if the reveal and the counter
// bump happen in the same synchronous handler, WorkspacePanel's first
// render already sees the bumped value, so its ref seeds post-bump and the
// diff-check that would trigger the tab switch never fires. A direct write
// has no such ordering to get wrong: whatever this function last set is
// what any render — pre-existing or freshly mounted — reads.
// `root` additionally scopes a multi-root workspace's panel (e.g. GitPanel) to
// a specific folder — otherwise it stays on whatever root the RootSwitcher
// was last left on, which can be a different repo than the one being revealed.
export function revealWorkspacePanelTab(workspaceId: string, tab: string, root?: string): void {
  const current = useSettings.getState().layout;
  if (tab === "diff") {
    reviewRequest = { workspaceId, panelWasHidden: current.panelCollapsedByWorkspace[workspaceId] ?? true };
  }
  void useSettings.getState().updateLayout({
    panelCollapsedByWorkspace: { ...current.panelCollapsedByWorkspace, [workspaceId]: false },
    panelActiveTabByWorkspace: { ...current.panelActiveTabByWorkspace, [workspaceId]: tab },
    ...(root ? { panelActiveRootByWorkspace: { ...current.panelActiveRootByWorkspace, [workspaceId]: root } } : {}),
  });
  window.dispatchEvent(new CustomEvent<PanelRevealDetail>(PANEL_REVEAL_EVENT, { detail: { workspaceId, tab } }));
}
