import { useCallback, useEffect, type Dispatch, type SetStateAction } from "react";
import { collectLeaves } from "@/lib/paneTree";
import { useWorkspaces, type SplitDirection } from "@/store/workspaces";
import { useCommandPaletteStore } from "@/store/commandPalette";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import type { SessionStatus } from "@/lib/sessionStatus";

type UseGlobalShortcutsOptions = {
  activeId: string | undefined;
  isWorkbenchSpace: boolean;
  canLaunchHere: boolean;
  isDashboardView: boolean;
  closeMainView: () => void;
  addSession: (workspaceId: string) => void;
  addTerminalSession: (workspaceId: string) => void;
  goToDashboard: () => void;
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
// SessionPane's onShortcut prop.
export function useGlobalShortcuts({
  activeId,
  isWorkbenchSpace,
  canLaunchHere,
  isDashboardView,
  closeMainView,
  addSession,
  addTerminalSession,
  goToDashboard,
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
  const handleShortcut = useCallback(
    (e: KeyboardEvent) => {
      // The palette owns keyboard input while it's open (its own onKeyDown
      // handles Arrow/Enter/Ctrl+K, Radix handles Escape) — don't let global
      // shortcuts fire behind it.
      if (useCommandPaletteStore.getState().isOpen) return false;

      // Read the active layout fresh rather than closing over it — its
      // reference changes on every PTY/status event, and depending on it here
      // would make handleShortcut (a prop of every WorkspacePaneLayer) change
      // identity just as often, defeating that component's React.memo.
      const activeLayout = activeId ? useWorkspaces.getState().layouts[activeId] : undefined;
      if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (overlayOwnsKeyboard()) return false;
        // Dashboard has no other dismiss affordance (unlike Settings/Project,
        // which own an onClose) — Escape returns to the workspace behind it.
        if (isDashboardView && activeId) {
          closeMainView();
          return true;
        }
        if (canLaunchHere && activeLayout?.activeSessionId) {
          focusActivePane(activeLayout.activeSessionId);
          return true;
        }
      }
      if (e.key === "?" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (overlayOwnsKeyboard()) return false;
        setShortcutsOpen(true);
        return true;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === "k") {
        setPaletteInitialQuery(undefined);
        setPaletteOpen(true);
        return true;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key === "p") {
        setPaletteInitialQuery("/");
        setPaletteOpen(true);
        return true;
      }
      if (e.ctrlKey && e.shiftKey && e.key === "T") {
        if (activeId && isWorkbenchSpace && canLaunchHere) addSession(activeId);
        return true;
      }
      if (e.ctrlKey && e.shiftKey && e.key === "S") {
        if (activeId && isWorkbenchSpace && canLaunchHere) addTerminalSession(activeId);
        return true;
      }
      if (e.ctrlKey && e.shiftKey && e.key === "N") {
        goToDashboard();
        return true;
      }
      if (e.ctrlKey && e.shiftKey && e.key === "E") {
        window.dispatchEvent(new Event("focus-sidebar"));
        return true;
      }
      // Plain Ctrl+B (no Shift) is deliberately avoided — handleShortcut also
      // runs as a focused SessionPane's onShortcut, and Terminal.tsx's
      // consumeAppShortcut would preventDefault() it before the \x02 byte
      // reaches the PTY, breaking the tmux prefix key / readline
      // backward-char / vim page-up for anyone with a terminal focused.
      if (e.ctrlKey && e.shiftKey && e.key === "B" && activeId && isWorkbenchSpace && canLaunchHere) {
        togglePanel();
        return true;
      }
      if (e.ctrlKey && e.shiftKey && e.key === "D" && activeId && isWorkbenchSpace && canLaunchHere) {
        openPanelTab("diff");
        return true;
      }
      // #287 asked for Ctrl+Shift+E here, but that combo was already claimed
      // by the sidebar-focus shortcut above (#283) — Ctrl+Shift+F instead.
      if (e.ctrlKey && e.shiftKey && e.key === "F" && activeId && isWorkbenchSpace && canLaunchHere) {
        openPanelTab("files");
        return true;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key === "Enter") {
        return focusNextBlockedSession();
      }
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key === "Enter") {
        return focusPreviousBlockedSession();
      }
      if (e.ctrlKey && e.shiftKey && e.key === "R" && isWorkbenchSpace && canLaunchHere) {
        setResizeMode((m) => !m);
        return true;
      }
      if (e.ctrlKey && e.altKey && (e.key === "ArrowRight" || e.key === "ArrowDown")) {
        const sid = activeLayout?.activeSessionId;
        if (activeId && sid && canLaunchHere) {
          splitPane(activeId, sid, e.key === "ArrowRight" ? "horizontal" : "vertical", "agent");
        }
        return true;
      }
      if (e.ctrlKey && e.altKey && e.key === "h") { if (canLaunchHere) focusAdjacentPane("left"); return true; }
      if (e.ctrlKey && e.altKey && e.key === "l") { if (canLaunchHere) focusAdjacentPane("right"); return true; }
      if (e.ctrlKey && e.altKey && e.key === "k") { if (canLaunchHere) focusAdjacentPane("up"); return true; }
      if (e.ctrlKey && e.altKey && e.key === "j") { if (canLaunchHere) focusAdjacentPane("down"); return true; }
      if (e.ctrlKey && e.altKey && e.key === "w") {
        const sid = activeLayout?.activeSessionId;
        const activeSession =
          activeLayout?.root && sid
            ? collectLeaves(activeLayout.root).find((l) => l.session.sessionId === sid)?.session
            : undefined;
        if (canLaunchHere && activeId && sid && activeSession) {
          const closeFocusedPane = () => {
            setFullscreenSessionId((cur) => (cur === sid ? undefined : cur));
            closeSession(activeId, sid);
          };
          requestClosePane(activeSession.status, closeFocusedPane);
        }
        return true;
      }
      return false;
    },
    [activeId, addSession, addTerminalSession, goToDashboard, splitPane, focusAdjacentPane, isWorkbenchSpace, canLaunchHere, isDashboardView, closeMainView, closeSession, requestClosePane, focusNextBlockedSession, focusPreviousBlockedSession, setShortcutsOpen, setPaletteOpen, setPaletteInitialQuery, setResizeMode, setFullscreenSessionId, togglePanel, openPanelTab],
  );

  // Catch shortcuts when focus is outside any terminal or other text-entry field —
  // otherwise a bare key like "?" typed into a form field (e.g. the grab-mode
  // confirmation sheet's comment textarea) opens the shortcuts modal instead of
  // being typed. xterm's own hidden input is itself a <textarea>, so this
  // generalized check also covers the terminal case the isolated check used to.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return;
      handleShortcut(e);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [handleShortcut]);

  return handleShortcut;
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
