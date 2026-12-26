import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { collectLeaves } from "@/lib/paneTree";
import { useWorkspaces, type SplitDirection } from "@/store/workspaces";
import { useCommandPaletteStore } from "@/store/commandPalette";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { reopenLastClosedPane } from "@/lib/closePane";
import { isHeldKeyRepeat } from "@/lib/heldKey";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import { matchesShortcut, paneIndexFromEvent, workspaceIndexFromEvent, type ShortcutId } from "@/lib/shortcuts";
import { PROJECTS_LANDMARK_LABEL } from "@/lib/projectsLandmark";
import { mruWorkspaceOrder, sidebarWorkspaceOrder } from "@/lib/workspaceOrder";
import type { SessionStatus } from "@/lib/sessionStatus";

type UseGlobalShortcutsOptions = {
  activeId: string | undefined;
  isWorkbenchSpace: boolean;
  canLaunchHere: boolean;
  // A full-window review hides the panes, so nothing may act on them.
  panesCovered: boolean;
  // The collapsed sidebar rail shows every workspace, ignoring collapsed groups.
  sidebarRail: boolean;
  addSession: (workspaceId: string) => void;
  addTerminalSession: (workspaceId: string) => void;
  goToDashboard: () => void;
  openAttentionQueue: () => void;
  openSettings: () => void;
  openWorkspace: (workspaceId: string) => void;
  splitPane: (workspaceId: string, sessionId: string, direction: SplitDirection, kind: "agent") => void;
  focusAdjacentPane: (direction: "left" | "right" | "up" | "down") => void;
  closeSession: (workspaceId: string, sessionId: string) => void;
  requestClosePane: (status: SessionStatus, onConfirmedClose: () => void) => void;
  focusNextBlockedSession: () => boolean;
  focusPreviousBlockedSession: () => boolean;
  setShortcutsOpen: Dispatch<SetStateAction<boolean>>;
  setPaletteOpen: Dispatch<SetStateAction<boolean>>;
  setPaletteInitialQuery: Dispatch<SetStateAction<string | undefined>>;
  setResizeMode: Dispatch<SetStateAction<boolean>>;
  setFullscreenSessionId: Dispatch<SetStateAction<string | undefined>>;
  togglePanel: () => void;
  openPanelTab: (tab: "diff" | "files") => void;
};

// Registers the app-wide keyboard-shortcut handling and a global keydown
// listener that skips terminals (they get raw keystrokes via xterm itself).
// Returns handleShortcut so it can also be wired directly into a focused
// SessionPane's onShortcut prop. Which chord triggers what lives in
// lib/shortcuts.ts.
export function useGlobalShortcuts({
  activeId,
  isWorkbenchSpace,
  canLaunchHere,
  panesCovered,
  sidebarRail,
  addSession,
  addTerminalSession,
  goToDashboard,
  openAttentionQueue,
  openSettings,
  openWorkspace,
  splitPane,
  focusAdjacentPane,
  closeSession,
  requestClosePane,
  focusNextBlockedSession,
  focusPreviousBlockedSession,
  setShortcutsOpen,
  setPaletteOpen,
  setPaletteInitialQuery,
  setResizeMode,
  setFullscreenSessionId,
  togglePanel,
  openPanelTab,
}: UseGlobalShortcutsOptions) {
  const mruCycleRef = useRef<MruCycle | null>(null);

  const handleShortcut = useCallback(
    (e: KeyboardEvent) => {
      // The palette owns keyboard input while it's open (its own onKeyDown
      // handles Arrow/Enter/its toggle chords, Radix handles Escape) — don't
      // let global shortcuts fire behind it.
      if (useCommandPaletteStore.getState().isOpen) return false;

      const is = (id: ShortcutId) => matchesShortcut(id, e);
      // Read the active layout fresh rather than closing over it — its
      // reference changes on every PTY/status event, and depending on it here
      // would make handleShortcut (a prop of every WorkspacePaneLayer) change
      // identity just as often, defeating that component's React.memo.
      const activeLayout = activeId ? useWorkspaces.getState().layouts[activeId] : undefined;
      const sid = activeLayout?.activeSessionId;
      const workspaceBlocker = !activeId || !isWorkbenchSpace
        ? "Open a workspace first"
        : !canLaunchHere ? "Switch back to the workspace view first" : undefined;
      const paneAreaBlocker = workspaceBlocker ?? (panesCovered ? "Go back to the panes first" : undefined);
      const paneBlocker = paneAreaBlocker ?? (sid ? undefined : "No focused pane");

      const paneIndex = paneIndexFromEvent(e);
      if (paneIndex !== null) {
        if (paneAreaBlocker) return false;
        const leaves = activeLayout ? collectLeaves(activeLayout.root) : [];
        const target = leaves[paneIndex - 1];
        if (!target) return false;
        useWorkspaces.getState().focusSession(activeId!, target.session.sessionId);
        focusActivePane(target.session.sessionId);
        return true;
      }

      if (is("focus-terminal")) {
        if (overlayOwnsKeyboard()) return false;
        if (canLaunchHere && !panesCovered && sid) {
          focusActivePane(sid);
          return true;
        }
        return false;
      }
      if (is("show-shortcuts")) {
        if (overlayOwnsKeyboard()) return false;
        setShortcutsOpen(true);
        return true;
      }
      if (is("command-palette")) {
        setPaletteInitialQuery(undefined);
        setPaletteOpen(true);
        return true;
      }
      if (is("file-open")) {
        setPaletteInitialQuery("/");
        setPaletteOpen(true);
        return true;
      }
      if (is("settings")) {
        openSettings();
        return true;
      }
      if (is("dashboard")) {
        goToDashboard();
        return true;
      }
      if (is("attention-queue")) {
        openAttentionQueue();
        return true;
      }
      if (is("focus-sidebar")) {
        window.dispatchEvent(new Event("focus-sidebar"));
        return true;
      }
      if (is("focus-cycle")) {
        // Terminal handles F6 itself and moves focus to the sidebar; the same
        // event then bubbles here and would send focus straight back.
        if (e.defaultPrevented) return false;
        const inSidebar = document.activeElement?.closest(`nav[aria-label="${PROJECTS_LANDMARK_LABEL}"]`);
        if (inSidebar && canLaunchHere && !panesCovered && sid) {
          focusActivePane(sid);
          return true;
        }
        if (overlayOwnsKeyboard()) return false;
        window.dispatchEvent(new Event("focus-sidebar"));
        return true;
      }
      const index = workspaceIndexFromEvent(e);
      if (index !== null) {
        const { workspaces, layouts } = useWorkspaces.getState();
        const order = sidebarWorkspaceOrder(
          workspaces,
          useProjects.getState().projects,
          layouts,
          sidebarRail ? [] : useSettings.getState().layout.collapsedSidebarGroups,
        );
        const target = order[index - 1];
        if (!target) return unavailable(`No workspace #${index} in the sidebar`);
        openWorkspace(target.id);
        return true;
      }
      if (is("workspace-mru-next") || is("workspace-mru-previous")) {
        const workspaces = useWorkspaces.getState().workspaces;
        const cycle = mruCycleRef.current ?? startMruCycle(mruWorkspaceOrder(workspaces, activeId), activeId);
        dropDeletedFromCycle(cycle, new Set(workspaces.map((w) => w.id)));
        const count = cycle.order.length;
        if (count - (cycle.index < 0 ? 0 : 1) < 1) return unavailable("No other workspace to switch to");
        const forward = !e.shiftKey;
        // -1 means "before the first entry": forward lands on the most recent,
        // backward on the least recent.
        const from = cycle.index < 0 ? (forward ? -1 : count) : cycle.index;
        cycle.index = (from + (forward ? 1 : -1) + count) % count;
        mruCycleRef.current = cycle;
        openWorkspace(cycle.order[cycle.index]);
        return true;
      }
      if (is("next-blocked")) return focusNextBlockedSession();
      if (is("previous-blocked")) return focusPreviousBlockedSession();

      const panelActions: [ShortcutId, () => void][] = [
        ["toggle-panel", togglePanel],
        ["panel-diff", () => openPanelTab("diff")],
        ["panel-files", () => openPanelTab("files")],
      ];
      for (const [id, run] of panelActions) {
        if (!is(id)) continue;
        if (workspaceBlocker) return unavailable(workspaceBlocker);
        run();
        return true;
      }
      const paneAreaActions: [ShortcutId, () => void][] = [
        ["new-agent-session", () => addSession(activeId!)],
        ["new-terminal-session", () => addTerminalSession(activeId!)],
        ["resize-mode", () => setResizeMode((m) => !m)],
        ["focus-pane-left", () => focusAdjacentPane("left")],
        ["focus-pane-right", () => focusAdjacentPane("right")],
        ["focus-pane-up", () => focusAdjacentPane("up")],
        ["focus-pane-down", () => focusAdjacentPane("down")],
      ];
      for (const [id, run] of paneAreaActions) {
        if (!is(id)) continue;
        if (paneAreaBlocker) return unavailable(paneAreaBlocker);
        run();
        return true;
      }
      if (is("split-right") || is("split-down")) {
        if (paneBlocker) return unavailable(paneBlocker);
        splitPane(activeId!, sid!, is("split-right") ? "horizontal" : "vertical", "agent");
        return true;
      }
      if (is("fullscreen-pane")) {
        if (paneBlocker) return unavailable(paneBlocker);
        setFullscreenSessionId((cur) => (cur === sid ? undefined : sid));
        return true;
      }
      if (is("close-pane")) {
        const activeSession = activeLayout?.root && sid
          ? collectLeaves(activeLayout.root).find((l) => l.session.sessionId === sid)?.session
          : undefined;
        if (paneBlocker || !activeSession) return unavailable(paneBlocker ?? "No focused pane");
        const closeFocusedPane = () => {
          setFullscreenSessionId((cur) => (cur === sid ? undefined : cur));
          closeSession(activeId!, sid!);
        };
        requestClosePane(activeSession.status, closeFocusedPane);
        return true;
      }
      if (is("reopen-pane")) {
        if (isHeldKeyRepeat(e)) return true;
        if (canLaunchHere && panesCovered) return unavailable("Go back to the panes first");
        return reopenLastClosedPane() || unavailable("No closed pane to reopen");
      }
      return false;
    },
    [activeId, sidebarRail, addSession, addTerminalSession, goToDashboard, openAttentionQueue, openSettings, openWorkspace, splitPane, focusAdjacentPane, isWorkbenchSpace, canLaunchHere, panesCovered, closeSession, requestClosePane, focusNextBlockedSession, focusPreviousBlockedSession, setShortcutsOpen, setPaletteOpen, setPaletteInitialQuery, setResizeMode, setFullscreenSessionId, togglePanel, openPanelTab],
  );

  // SessionPane's memo ignores onShortcut, so a pane keeps the first handler it
  // got. Hand out one stable function that always runs the current one.
  const latestHandlerRef = useRef(handleShortcut);
  useEffect(() => { latestHandlerRef.current = handleShortcut; }, [handleShortcut]);
  const stableHandleShortcut = useCallback((e: KeyboardEvent) => latestHandlerRef.current(e), []);

  // Ctrl+Tab cycles like Alt+Tab: the MRU order is snapshotted on the first
  // press and walked while Ctrl stays held, so switching (which itself bumps
  // lastOpenedAt) doesn't reshuffle the list mid-cycle.
  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Control") mruCycleRef.current = null;
    };
    const onBlur = () => { mruCycleRef.current = null; };
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // Catch shortcuts when focus is outside any terminal or other text-entry field —
  // otherwise a bare key like "?" typed into a form field (e.g. the grab-mode
  // confirmation sheet's comment textarea) opens the shortcuts modal instead of
  // being typed. xterm's own hidden input is itself a <textarea>, so this
  // generalized check also covers the terminal case the isolated check used to.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return;
      // Otherwise e.g. Alt+Left would also run WebView2's history-back.
      if (handleShortcut(e)) e.preventDefault();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleShortcut]);

  return stableHandleShortcut;
}

type MruCycle = { order: string[]; index: number };

// Index 0 is the active workspace when there is one; otherwise -1, so the first
// Ctrl+Tab opens the most recent workspace rather than skipping it.
function startMruCycle(order: string[], activeId: string | undefined): MruCycle {
  return { order, index: activeId && order[0] === activeId ? 0 : -1 };
}

// A workspace deleted mid-cycle leaves the snapshot; the position follows the
// entry it was on, or — if that entry itself went — stays just before its old
// slot so the next Ctrl+Tab continues from there.
function dropDeletedFromCycle(cycle: MruCycle, liveIds: Set<string>) {
  const current = cycle.order[cycle.index];
  cycle.order = cycle.order.filter((id) => liveIds.has(id));
  if (current === undefined) return;
  const index = cycle.order.indexOf(current);
  cycle.index = index >= 0 ? index : Math.min(cycle.index, cycle.order.length) - 1;
}

// A shortcut that can't act right now still claims the key, but says why
// instead of silently doing nothing. One toast id so repeats replace it.
function unavailable(message: string): true {
  toast(message, { id: "shortcut-unavailable" });
  return true;
}

export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT";
}

// Radix overlays (popovers, context menus, dialogs, menus, selects) own the
// keyboard while open — they handle their own Escape dismiss + focus-restore-
// to-trigger. Excluding [data-state=closed] matters because Presence keeps an
// overlay mounted through its exit animation, so a still-animating-out node
// would otherwise keep swallowing the next Escape/"?".
function overlayOwnsKeyboard(): boolean {
  return document.querySelector(
    "[role=dialog]:not([data-state=closed]),[role=alertdialog]:not([data-state=closed]),[role=menu]:not([data-state=closed]),[role=listbox]:not([data-state=closed])",
  ) !== null;
}
