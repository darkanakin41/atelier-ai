import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";
import { collectLeaves } from "@/lib/paneTree";
import { useWorkspaces, type SplitDirection } from "@/store/workspaces";
import { useCommandPaletteStore } from "@/store/commandPalette";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import { matchesShortcut, workspaceIndexFromEvent, type ShortcutId } from "@/lib/shortcuts";
import { mruWorkspaceOrder, sidebarWorkspaceOrder } from "@/lib/workspaceOrder";
import type { SessionStatus } from "@/lib/sessionStatus";

type UseGlobalShortcutsOptions = {
  activeId: string | undefined;
  isWorkbenchSpace: boolean;
  canLaunchHere: boolean;
  addSession: (workspaceId: string) => void;
  addTerminalSession: (workspaceId: string) => void;
  goToDashboard: () => void;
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
  addSession,
  addTerminalSession,
  goToDashboard,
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
  const mruCycleRef = useRef<{ order: string[]; index: number } | null>(null);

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
      const paneBlocker = workspaceBlocker ?? (sid ? undefined : "No focused pane");

      if (is("focus-terminal")) {
        if (overlayOwnsKeyboard()) return false;
        if (canLaunchHere && sid) {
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
      if (is("focus-sidebar")) {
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
          useSettings.getState().layout.collapsedSidebarGroups,
        );
        const target = order[index - 1];
        if (!target) return unavailable(`No workspace #${index} in the sidebar`);
        openWorkspace(target.id);
        return true;
      }
      if (is("workspace-mru-next") || is("workspace-mru-previous")) {
        const cycle = mruCycleRef.current ?? { order: mruWorkspaceOrder(useWorkspaces.getState().workspaces, activeId), index: 0 };
        const count = cycle.order.length;
        if (count < 2) return unavailable("No other workspace to switch to");
        cycle.index = (cycle.index + (e.shiftKey ? count - 1 : 1)) % count;
        mruCycleRef.current = cycle;
        openWorkspace(cycle.order[cycle.index]);
        return true;
      }
      if (is("next-blocked")) return focusNextBlockedSession();
      if (is("previous-blocked")) return focusPreviousBlockedSession();

      const workspaceActions: [ShortcutId, () => void][] = [
        ["new-agent-session", () => addSession(activeId!)],
        ["new-terminal-session", () => addTerminalSession(activeId!)],
        ["toggle-panel", togglePanel],
        ["panel-diff", () => openPanelTab("diff")],
        ["panel-files", () => openPanelTab("files")],
        ["resize-mode", () => setResizeMode((m) => !m)],
        ["focus-pane-left", () => focusAdjacentPane("left")],
        ["focus-pane-right", () => focusAdjacentPane("right")],
        ["focus-pane-up", () => focusAdjacentPane("up")],
        ["focus-pane-down", () => focusAdjacentPane("down")],
      ];
      for (const [id, run] of workspaceActions) {
        if (!is(id)) continue;
        if (workspaceBlocker) return unavailable(workspaceBlocker);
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
      return false;
    },
    [activeId, addSession, addTerminalSession, goToDashboard, openSettings, openWorkspace, splitPane, focusAdjacentPane, isWorkbenchSpace, canLaunchHere, closeSession, requestClosePane, focusNextBlockedSession, focusPreviousBlockedSession, setShortcutsOpen, setPaletteOpen, setPaletteInitialQuery, setResizeMode, setFullscreenSessionId, togglePanel, openPanelTab],
  );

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

  return handleShortcut;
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
