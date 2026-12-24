import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  PANEL_WIDTH_DEFAULT,
  getReviewEntryWidth,
  getReviewPanelMax,
  readPanelReviewPreference,
  writePanelReviewPreference,
} from "@/lib/panelWidth";
import { isDismissableLayerOpen } from "@/lib/useEscapeToClose";
import { isTypingTarget } from "@/lib/useGlobalShortcuts";
import { takeReviewRequest } from "@/lib/workspacePanelTab";
import { useSettings } from "@/store/settings";
import { useWorkspaces } from "@/store/workspaces";

/** A review that covers the panes. `hidesPanel` when the panel goes with it, as it was hidden before. */
export type FullWindowReview = { workspaceId: string; hidesPanel: boolean };

type Options = {
  workspaceId: string;
  activeTab: string;
  /** The width of the docked panel. */
  width: number;
  /** The window is too small for a review beside the panes, so a review covers them. */
  fullWindowReview: boolean;
  overlay: boolean;
  onFullWindowReviewChange?: (review: FullWindowReview | null) => void;
  onHide?: () => void;
};

/** When the Diff tab is a review: it widens the panel or covers the panes, and gives the room back after. */
export function useReviewMode({
  workspaceId,
  activeTab,
  width,
  fullWindowReview,
  overlay,
  onFullWindowReviewChange,
  onHide,
}: Options) {
  const updateLayout = useSettings((s) => s.updateLayout);
  const [reviewMode, setReviewModeState] = useState(false);
  const reviewModeRef = useRef(false);
  const reviewRestoreWidthRef = useRef<number | null>(null);
  const reviewWidthPersistedRef = useRef<number | null>(null);
  const reviewWorkspaceRef = useRef(workspaceId);
  const shownTabRef = useRef<string | null>(null);
  const hideAfterReviewRef = useRef(false);
  const fullWindowReviewRef = useRef(fullWindowReview);
  useEffect(() => {
    fullWindowReviewRef.current = fullWindowReview;
  }, [fullWindowReview]);

  const setReviewMode = useCallback((next: boolean) => {
    reviewModeRef.current = next;
    setReviewModeState(next);
  }, []);

  const enterReview = useCallback((hideAfter = false) => {
    const current = useSettings.getState().layout.panelWidth;
    const preference = readPanelReviewPreference(workspaceId);
    // When the app relaunches with the Diff tab already active, the persisted
    // panelWidth is the review width from last session — use the saved
    // pre-review width instead of treating the wide width as "previous".
    const restoreWidth =
      preference.reviewWidth === current && preference.restoreWidth !== null
        ? preference.restoreWidth
        : current;
    reviewRestoreWidthRef.current = restoreWidth;
    reviewWidthPersistedRef.current = null;
    writePanelReviewPreference(workspaceId, { autoEnter: true, restoreWidth });
    hideAfterReviewRef.current = hideAfter;
    setReviewMode(true);
  }, [workspaceId, setReviewMode]);

  const exitReview = useCallback(
    (reviewedWorkspaceId: string, rememberExit = false) => {
      writePanelReviewPreference(reviewedWorkspaceId, {
        ...(fullWindowReviewRef.current ? {} : { reviewWidth: useSettings.getState().layout.panelWidth }),
        ...(rememberExit ? { autoEnter: false } : {}),
      });
      const restoredWidth =
        reviewRestoreWidthRef.current
        ?? readPanelReviewPreference(reviewedWorkspaceId).restoreWidth
        ?? PANEL_WIDTH_DEFAULT;
      reviewRestoreWidthRef.current = null;
      reviewWidthPersistedRef.current = null;
      setReviewMode(false);
      if (useSettings.getState().layout.panelWidth !== restoredWidth) {
        void updateLayout({ panelWidth: restoredWidth });
      }
    },
    [updateLayout, setReviewMode],
  );

  useEffect(() => {
    let previousTab = shownTabRef.current;
    shownTabRef.current = activeTab;
    if (reviewWorkspaceRef.current !== workspaceId) {
      if (reviewModeRef.current) exitReview(reviewWorkspaceRef.current);
      reviewWorkspaceRef.current = workspaceId;
      previousTab = null;
    }
    if (activeTab !== "diff") {
      if (reviewModeRef.current) exitReview(workspaceId);
      return;
    }
    const request = takeReviewRequest(workspaceId);
    if (reviewModeRef.current || !readPanelReviewPreference(workspaceId).autoEnter) return;
    // Opening a workspace has to show its panes, so covering them takes a choice.
    const asked = request !== null || (previousTab !== null && previousTab !== "diff");
    if (asked || !fullWindowReviewRef.current) enterReview(request?.panelWasHidden);
  }, [activeTab, workspaceId, enterReview, exitReview]);

  useEffect(() => {
    // The ref too: the effect above can have just left the review of another workspace.
    if (!reviewMode || !reviewModeRef.current) return;
    const { panelWidth, sidebarWidth, sidebarCollapsed } = useSettings.getState().layout;
    const reviewWidth = fullWindowReview
      ? reviewRestoreWidthRef.current ?? panelWidth
      : getReviewEntryWidth(
          panelWidth,
          readPanelReviewPreference(workspaceId).reviewWidth,
          window.innerWidth,
          getReviewPanelMax(window.innerWidth, sidebarWidth, sidebarCollapsed),
        );
    if (reviewWidth !== panelWidth) void updateLayout({ panelWidth: reviewWidth });
  }, [reviewMode, fullWindowReview, workspaceId, updateLayout]);

  useEffect(() => {
    if (reviewMode && fullWindowReview) {
      reviewWidthPersistedRef.current = null;
      return;
    }
    if (reviewMode) {
      if (reviewWidthPersistedRef.current === null) {
        reviewWidthPersistedRef.current = width;
        return;
      }
      if (reviewWidthPersistedRef.current === width) return;
      reviewWidthPersistedRef.current = width;
      writePanelReviewPreference(workspaceId, { reviewWidth: width });
      return;
    }
    reviewWidthPersistedRef.current = null;
    const timer = setTimeout(() => writePanelReviewPreference(workspaceId, { restoreWidth: width }), 250);
    return () => clearTimeout(timer);
  }, [reviewMode, fullWindowReview, width, workspaceId]);

  const coversPanes = reviewMode && fullWindowReview;
  const leaveReview = useCallback((rememberExit: boolean) => {
    if (fullWindowReviewRef.current && (overlay || hideAfterReviewRef.current)) onHide?.();
    else exitReview(workspaceId, rememberExit);
  }, [workspaceId, overlay, onHide, exitReview]);

  const toggleReview = useCallback(() => {
    if (reviewModeRef.current) leaveReview(true);
    else enterReview();
  }, [enterReview, leaveReview]);

  // Before the paint: the panel already covers the panes, and the app has yet to lock them.
  useLayoutEffect(() => {
    if (!coversPanes) return;
    onFullWindowReviewChange?.({ workspaceId, hidesPanel: hideAfterReviewRef.current });
    return () => onFullWindowReviewChange?.(null);
  }, [coversPanes, workspaceId, onFullWindowReviewChange]);

  // Opening a session, or starting one, has to show it.
  const paneTarget = useWorkspaces((s) => `${s.openRequest}:${s.layouts[workspaceId]?.activeSessionId}`);
  const shownPaneTargetRef = useRef(paneTarget);
  useEffect(() => {
    if (shownPaneTargetRef.current === paneTarget) return;
    shownPaneTargetRef.current = paneTarget;
    if (reviewModeRef.current && fullWindowReviewRef.current) leaveReview(false);
  }, [paneTarget, leaveReview]);

  // The keyboard must not stay with a terminal that nobody sees.
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (coversPanes && !panelRef.current?.contains(document.activeElement)) panelRef.current?.focus();
  }, [coversPanes]);

  // Captured and stopped, so one press does one thing: it leaves a field, or the
  // review, and never goes on to the shortcut that focuses the terminal.
  useEffect(() => {
    if (!coversPanes) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || isDismissableLayerOpen()) return;
      const typing = isTypingTarget(document.activeElement);
      if (typing && !panelRef.current?.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (typing) panelRef.current?.focus();
      else leaveReview(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [coversPanes, leaveReview]);

  return { reviewMode, coversPanes, toggleReview, panelRef };
}
