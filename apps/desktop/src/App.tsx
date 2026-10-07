import { useEffect, useCallback, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Plus, SquareTerminal, PanelRightClose, PanelRightOpen, PanelLeftClose, PanelLeftOpen, LayoutDashboard, CircleHelp, Globe, Settings, MoreHorizontal, LayoutGrid, FolderPlus } from "lucide-react";
import { toast } from "sonner";
import { IconButton } from "@/components/atoms/IconButton";
import { Toaster } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { WorkspaceSettingsButton } from "@/components/molecules/WorkspaceSettingsButton";
import { Sidebar } from "@/components/Sidebar";
import { cn } from "@/lib/utils";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { WorkspacePanel } from "@/components/WorkspacePanel";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { useThemeVars } from "@/lib/useThemeVars";
import { collectLeaves, findLeaf, resolveActiveModel } from "@/lib/paneTree";
import { statsSessionId } from "@/lib/sessionStats";
import { useSessionStats } from "@/store/sessionStats";
import { WorkspacePaneLayer } from "@/components/organisms/WorkspacePaneLayer";
import { computeDropZone } from "@/lib/dropZone";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { LoadingState } from "@/components/atoms/LoadingState";
import { Dashboard } from "@/components/organisms/Dashboard";
import { SettingsScreen } from "@/components/organisms/SettingsScreen";
import { ProjectScreen } from "@/components/organisms/ProjectScreen";
import { UsageView } from "@/components/organisms/UsageView";
import { CommandPalette } from "@/components/organisms/CommandPalette";
import { ShortcutsModal } from "@/components/organisms/ShortcutsModal";
import { NewWorkspaceDialog } from "@/components/organisms/NewWorkspaceDialog";
import { NotificationCenter } from "@/components/organisms/NotificationCenter";
import { useConfirm } from "@/lib/useConfirm";
import { LaunchPopover } from "@/components/molecules/LaunchPopover";
import { Breadcrumb } from "@/components/molecules/Breadcrumb";
import { MachineIndicator } from "@/components/atoms/MachineIndicator";
import { UsageWarningBadge } from "@/components/molecules/UsageWarningBadge";
import { useUsageWarning } from "@/lib/useUsageWarning";
import { useNotificationWatcher } from "@/lib/useNotificationWatcher";
import { useGlobalStatusListener } from "@/lib/globalStatusListener";
import { useGlobalExitListener } from "@/lib/globalExitListener";
import { useResizeMode } from "@/lib/useResizeMode";
import { useWorkspaceScopedLayoutField } from "@/lib/useWorkspaceScopedLayoutField";
import { getPanelWidthMax } from "@/lib/panelWidth";
import { useElementWidth } from "@/lib/useElementWidth";
import { SIDEBAR_WIDTH_MIN, resolveResponsiveLayout } from "@/lib/responsiveLayout";
import { useAppBootstrap } from "@/lib/useAppBootstrap";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";
import { withShortcut } from "@/lib/shortcuts";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import { useTraySync } from "@/lib/useTraySync";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { sessionLabel } from "@/lib/sessionLabel";
import { blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { computeBreadcrumbSegments, isSameMainView, type MainView } from "@/lib/breadcrumbSegments";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { StatusBar } from "@/components/atoms/StatusBar";
import { useWorkspaces, useActiveWorkspace, useActiveLayout, useBlockedSessionCount, collectBlockedQueue } from "@/store/workspaces";
import { useAnnouncer } from "@/store/announcer";
import { useProjects } from "@/store/projects";
import { resolveInheritedLaunchDefaults } from "@/lib/resolveInheritedConfig";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { useActiveAccountLabel } from "@/lib/useActiveAccountLabel";
import { hostKeyFor, hasLiveAgentSessionsOnHost, confirmAccountSwitchIfNeeded } from "@/lib/accountSwitchWarning";
import { openFolderAsWorkspace, launchRemoteFolderAsWorkspace, NEW_WORKSPACE_ACTION, NEW_WORKSPACE_LABEL } from "@/lib/openFolderWorkspace";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import { WindowControls } from "@/components/molecules/WindowControls";

// Hoisted so useSensor's internal useMemo (keyed on [sensor, options]) sees a
// stable `options` reference across renders — an inline object literal here
// would be a new reference every render, making `sensors` (passed down to
// every WorkspacePaneLayer) change identity every render too and defeating
// that component's React.memo.
const SENSOR_OPTIONS = { activationConstraint: { distance: 5 } };
// sortableKeyboardCoordinates works off DndContext's own droppable rects
// (closest one in the pressed arrow's direction) — it doesn't require
// @dnd-kit/sortable's SortableContext, which panes don't use, only its
// coordinate-getter helper (#409).
const KEYBOARD_SENSOR_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates };

// Shared by the Dashboard and Project overlays — both sit above the workspace
// pane tree at the same layer. Settings itself is now a portaled Radix Dialog
// rather than sharing this classname (see #302).
const MAIN_VIEW_OVERLAY_CLASSNAME = "absolute inset-0 z-40 bg-background";

const SIDEBAR_WIDTH_MAX = 400;
const PANEL_WIDTH_MIN = 220;

// Shared by focusNextBlockedSession/focusPreviousBlockedSession. Dismisses
// whatever overlay is up whenever there's a blocked session to show, even
// when the "jump" is a no-op because the single blocked session is already
// the active one — `jumped` alone would otherwise leave the overlay stuck up
// with no way to tell the user their click did anything.
function dismissOverlayOnJump(jump: () => boolean, hasBlockedSessions: boolean, closeMainView: () => void): boolean {
  const jumped = jump();
  if (jumped || hasBlockedSessions) closeMainView();
  return jumped;
}

function App() {
  const announcement = useAnnouncer((s) => s.message);
  const announcementId = useAnnouncer((s) => s.id);
  useNotificationWatcher();
  useGlobalStatusListener();
  useGlobalExitListener();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const loaded = useWorkspaces((s) => s.loaded);
  const addSession = useWorkspaces((s) => s.addSession);
  const addTerminalSession = useWorkspaces((s) => s.addTerminalSession);
  const closeSession = useWorkspaces((s) => s.closeSession);
  const splitPane = useWorkspaces((s) => s.splitPane);
  const reorganizeLayout = useWorkspaces((s) => s.reorganizeLayout);
  const dropSession = useWorkspaces((s) => s.dropSession);
  const openWorkspace = useWorkspaces((s) => s.open);
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const runScript = useWorkspaces((s) => s.runScript);
  const addLogSession = useWorkspaces((s) => s.addLogSession);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const panelRevealRequest = useWorkspaces((s) => (activeId ? s.panelRevealRequest[activeId] ?? 0 : 0));
  const stepResize = useWorkspaces((s) => s.stepResize);
  const focusAdjacentPane = useWorkspaces((s) => s.focusAdjacentPane);
  const focusNextBlockedSessionRaw = useWorkspaces((s) => s.focusNextBlockedSession);
  const focusPreviousBlockedSessionRaw = useWorkspaces((s) => s.focusPreviousBlockedSession);
  const jumpToSession = useWorkspaces((s) => s.jumpToSession);
  const createWorkspace = useWorkspaces((s) => s.create);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const globalLaunchDefaults = useSettings((s) => s.defaultLaunchOptions);
  const lastSeenVersion = useSettings((s) => s.lastSeenVersion);
  const blockedSessionCount = useBlockedSessionCount();
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;
  const hasNewVersion = !!currentVersion && lastSeenVersion !== currentVersion;

  // Routed through the app-level announcer rather than a role="status" span
  // on the pill itself: that pill only exists in the DOM while
  // blockedSessionCount > 0, so a live region nested inside it would neither
  // announce the very first session going blocked (the region enters the DOM
  // already populated, which most screen readers don't treat as a mutation)
  // nor the last one clearing (the region — and its "you're all clear" text —
  // would be removed, not updated).
  const prevBlockedSessionCountRef = useRef(blockedSessionCount);
  useEffect(() => {
    if (blockedSessionCount !== prevBlockedSessionCountRef.current) {
      useAnnouncer.getState().announce(
        blockedSessionCount > 0 ? blockedSessionLabel(blockedSessionCount) : "No sessions need you",
      );
      prevBlockedSessionCountRef.current = blockedSessionCount;
    }
  }, [blockedSessionCount]);

  const activeWorkspace = useActiveWorkspace();
  const activeLayout = useActiveLayout();
  const activeSessionId = activeLayout?.activeSessionId;
  const isWorkbenchSpace = !!activeWorkspace;

  // Position of the active session within the global blocked-session queue —
  // undefined unless the focused session is itself one of the blocked ones,
  // so the header pill only shows "i/n" while parked in the queue.
  const blockedPosition = useMemo(() => {
    if (!activeId || !activeSessionId) return undefined;
    const blocked = collectBlockedQueue(workspaces, layouts);
    const index = blocked.findIndex((b) => b.workspaceId === activeId && b.sessionId === activeSessionId);
    return index === -1 ? undefined : { index: index + 1, total: blocked.length };
  }, [workspaces, layouts, activeId, activeSessionId]);

  useThemeVars();
  const usageWarning = useUsageWarning();
  useAppBootstrap();
  const { confirm: confirmQuit, confirmDialogJsx: quitConfirmDialogJsx } = useConfirm();
  const { requestClose: requestClosePane, confirmDialogJsx: closePaneConfirmDialogJsx } = useConfirmedPaneClose();
  const { confirm: confirmAccountSwitch, confirmDialogJsx: accountSwitchConfirmDialogJsx } = useConfirm();
  const hostActiveAccount = useClaudeAccounts((s) => s.hostActiveAccount);
  const activeHostKey = hostKeyFor(activeWorkspace?.remoteHost);
  // hostActiveAccount is the same advisory, may-go-stale mapping the account-switch
  // warning uses (see store/claudeAccounts.ts) — last known, not a live read of the
  // host's actual credentials file.
  const activeAccountId = hostActiveAccount[activeHostKey];
  const activeAccountLabel = useActiveAccountLabel(activeWorkspace?.remoteHost, activeAccountId);
  const activeIdentity = activeAccountLabel ? `${activeAccountLabel}@${activeHostKey}` : undefined;

  const activeWorkspaceProject = useProjects((s) =>
    activeWorkspace ? s.projects.find((p) => p.id === activeWorkspace.projectId) : undefined,
  );
  const activeSessionModel = useMemo(
    () =>
      resolveActiveModel(
        activeLayout,
        resolveInheritedLaunchDefaults(globalLaunchDefaults, activeWorkspaceProject?.launchDefaults, activeWorkspace?.launchDefaults).model,
      ),
    [activeLayout, activeWorkspace, activeWorkspaceProject, globalLaunchDefaults],
  );

  const focusedSession = activeLayout ? findLeaf(activeLayout.root, activeLayout.activeSessionId)?.session : undefined;
  const activeStatsId = focusedSession && activeWorkspace ? statsSessionId(focusedSession, activeWorkspace.agentId) : undefined;
  const activeSessionStats = useSessionStats((s) => (activeStatsId ? s.byId[activeStatsId] : undefined));

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteInitialQuery, setPaletteInitialQuery] = useState<string | undefined>(undefined);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const layout = useSettings((s) => s.layout);
  const updateLayout = useSettings((s) => s.updateLayout);
  // Collapsed by default with no active workspace; otherwise scoped to the
  // active workspace so toggling the panel in one workspace doesn't open it
  // in another (#274).
  const [panelCollapsed, setPanelCollapsed] = useWorkspaceScopedLayoutField(
    "panelCollapsedByWorkspace",
    activeId,
    true,
  );
  const [layoutRowRef, layoutRowWidth] = useElementWidth<HTMLDivElement>();
  const [sidebarPeek, setSidebarPeek] = useState(false);
  const [panelPeek, setPanelPeek] = useState(false);
  const responsive = resolveResponsiveLayout({
    containerWidth: layoutRowWidth,
    sidebarWidth: layout.sidebarWidth,
    panelWidth: layout.panelWidth,
    sidebarCollapsed: layout.sidebarCollapsed,
    panelCollapsed,
    sidebarPeek,
    panelPeek,
  });
  const sidebarCollapsed = responsive.sidebarCollapsed;
  const panelHidden = responsive.panelMode === "hidden";
  const panelFits = responsive.panelFits;
  // Peeks are a temporary responsive override, so they end as soon as the
  // layout no longer needs them (or the workspace changes) rather than lingering.
  useEffect(() => {
    if (!responsive.narrow) setSidebarPeek(false);
  }, [responsive.narrow]);
  useEffect(() => {
    if (responsive.panelFits) setPanelPeek(false);
  }, [responsive.panelFits]);
  useEffect(() => setPanelPeek(false), [activeId]);
  // Keyed by workspace id, not just the counter value — switching activeId to
  // a workspace whose panelRevealRequest happens to differ from the previous
  // workspace's must not itself read as a reveal request.
  const panelRevealRequestRef = useRef({ workspaceId: activeId, value: panelRevealRequest });
  useEffect(() => {
    const prev = panelRevealRequestRef.current;
    if (prev.workspaceId === activeId && panelRevealRequest !== prev.value) {
      if (panelFits) setPanelCollapsed(() => false);
      else setPanelPeek(true);
    }
    panelRevealRequestRef.current = { workspaceId: activeId, value: panelRevealRequest };
  }, [activeId, panelRevealRequest, panelFits, setPanelCollapsed]);
  const [fullscreenSessionId, setFullscreenSessionId] = useState<string | undefined>(undefined);
  const mainView = layout.mainView;
  // In-memory only, one level deep: lets Project/Usage's Back return to the
  // screen they were opened from. goBack clears it so two screens opened from
  // each other can't bounce Back between themselves forever.
  const previousMainViewRef = useRef<MainView | undefined>(undefined);
  const setMainView = useCallback(
    (updater: MainView | ((prev: MainView) => MainView)) => {
      const current = useSettings.getState().layout.mainView;
      const next = typeof updater === "function" ? updater(current) : updater;
      if (!isSameMainView(current, next)) previousMainViewRef.current = current;
      void updateLayout({ mainView: next });
    },
    [updateLayout],
  );
  const goBack = useCallback((): MainView => {
    const target = previousMainViewRef.current ?? { kind: "workspace" };
    previousMainViewRef.current = undefined;
    void updateLayout({ mainView: target });
    return target;
  }, [updateLayout]);
  const isWorkspaceView = mainView.kind === "workspace";
  // Matches the Dashboard overlay's own render condition below (it also
  // covers the no-active-workspace fallback within the workspace view), so
  // the header button's active state agrees with what's actually on screen.
  const isDashboardView = mainView.kind === "dashboard" || (isWorkspaceView && !activeId);
  const viewingProject = useProjects((s) =>
    mainView.kind === "project" ? s.projects.find((p) => p.id === mainView.projectId) : undefined,
  );
  const closeMainView = useCallback(
    () => setMainView((v) => (v.kind === "workspace" ? v : { kind: "workspace" })),
    [setMainView],
  );
  // Shared by SettingsScreen/CommandPalette/ShortcutsModal's onClose — only
  // refocus the terminal when the workspace view is what's left showing;
  // `isWorkspaceView` is passed explicitly rather than read from `mainView`
  // here because SettingsScreen's onClose calls closeMainView() in the same
  // handler, so `mainView.kind` itself hasn't updated yet by the time this runs.
  const focusActiveTerminalIfWorkspace = useCallback(
    (isWorkspaceView: boolean) => {
      if (isWorkspaceView && activeSessionId) focusActivePane(activeSessionId);
    },
    [activeSessionId],
  );
  // Shared by openSettings/resetSettingsTab/SettingsScreen's onTabChange —
  // every navigation to a Settings tab both switches the view and persists
  // the tab as the default for the next time Settings opens (#369).
  const goToSettingsTab = useCallback((tab: string) => {
    void updateLayout({ mainView: { kind: "settings", tab }, lastSettingsTab: tab });
  }, [updateLayout]);
  // Preserve the current tab when Settings is already open and no explicit
  // tab was requested (e.g. re-clicking the header gear) — only an explicit
  // tab argument (deep-links from the command palette, etc.) should switch it.
  // Otherwise falls back to the last tab the user viewed, persisted across
  // closes and relaunches (#369), rather than always reopening on General.
  const openSettings = useCallback((tab?: string) => {
    const current = useSettings.getState().layout;
    goToSettingsTab(tab ?? (current.mainView.kind === "settings" ? current.mainView.tab : current.lastSettingsTab));
  }, [goToSettingsTab]);
  const openProject = useCallback((projectId: string) => {
    setMainView({ kind: "project", projectId });
  }, [setMainView]);
  const handleOpenWorkspace = useCallback(
    (id: string) => {
      setMainView({ kind: "workspace" });
      openWorkspace(id);
    },
    [openWorkspace, setMainView],
  );
  // Leaves activeId untouched — see the Dashboard overlay's render comment below.
  const goToDashboard = useCallback(() => {
    setMainView({ kind: "dashboard" });
  }, [setMainView]);
  const openUsage = useCallback(() => {
    setMainView({ kind: "usage" });
  }, [setMainView]);
  const leaveToPreviousView = useCallback(() => {
    focusActiveTerminalIfWorkspace(goBack().kind === "workspace");
  }, [goBack, focusActiveTerminalIfWorkspace]);
  // Only when there's a workspace behind it — with none, the Dashboard is
  // also the workspace view's own fallback, so there's nothing to leave to.
  const closeDashboard = useCallback(() => {
    if (!activeId) return;
    closeMainView();
    focusActiveTerminalIfWorkspace(true);
  }, [activeId, closeMainView, focusActiveTerminalIfWorkspace]);
  // Jumping to a blocked session focuses it in its workspace, but that
  // workspace stays hidden behind the Dashboard/Settings/Project overlay
  // unless the jump also returns to the workspace view.
  const focusNextBlockedSession = useCallback(
    () => dismissOverlayOnJump(focusNextBlockedSessionRaw, blockedSessionCount > 0, closeMainView),
    [focusNextBlockedSessionRaw, blockedSessionCount, closeMainView],
  );
  const focusPreviousBlockedSession = useCallback(
    () => dismissOverlayOnJump(focusPreviousBlockedSessionRaw, blockedSessionCount > 0, closeMainView),
    [focusPreviousBlockedSessionRaw, blockedSessionCount, closeMainView],
  );
  // A handful of components (NotificationCenter's jump-to, CommandPalette's
  // MRU rows and ghost-workspace open, ImportWorkspaceButton) call the
  // workspaces store's open() directly rather than through handleOpenWorkspace,
  // so they can't call closeMainView themselves. Watching openRequest here
  // covers all of them centrally instead of threading a dismiss callback
  // through each — keyed on the request counter rather than activeId itself,
  // since open() bumps it even when the target is already the active
  // workspace (the common case for an MRU row), which activeId wouldn't
  // reflect as a change. Safe against background auto-focus: only open()
  // bumps openRequest — the session-lifecycle code that reassigns focus after
  // a pane exits/closes calls focusSession alone, which only touches a
  // workspace's own layout.
  const openRequest = useWorkspaces((s) => s.openRequest);
  useEffect(() => {
    if (openRequest) closeMainView();
  }, [openRequest, closeMainView]);
  // Only reachable via the breadcrumb's "Settings" segment, which itself
  // only renders while mainView.kind === "settings" — no guard needed here.
  const resetSettingsTab = useCallback(() => {
    goToSettingsTab(SETTINGS_TABS[0].id);
  }, [goToSettingsTab]);

  const breadcrumbSegments = useMemo(
    () =>
      computeBreadcrumbSegments({
        // The no-active-workspace fallback shows the Dashboard too, so it gets
        // the same trail as the explicit view.
        mainView: isDashboardView ? { kind: "dashboard" } : mainView,
        activeWorkspace,
        activeWorkspaceProject,
        viewingProject,
        activeLayout,
        actions: { openProject, closeMainView, resetSettingsTab },
      }),
    [mainView, isDashboardView, viewingProject, activeWorkspaceProject, activeWorkspace, activeLayout, openProject, closeMainView, resetSettingsTab],
  );

  const [resizeMode, setResizeMode] = useResizeMode(
    activeId,
    activeSessionId,
    stepResize,
    activeSessionId ? () => focusActivePane(activeSessionId) : undefined,
  );
  // Leaving the workspace view (e.g. to the Dashboard overlay) must clear
  // resize mode — its own capture-phase keydown handler (see useResizeMode)
  // isn't gated on mainView, so it would keep intercepting h/j/k/l meant for
  // the overlay and resizing the now-hidden pane tree. The explicit blur is
  // belt-and-braces alongside the pane tree's `inert` (below): making a
  // subtree inert already blurs whatever's focused inside it per spec, but
  // this covers focus sitting anywhere else in the document too.
  useEffect(() => {
    if (!isWorkspaceView) {
      setResizeMode(false);
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    }
  }, [mainView.kind, isWorkspaceView, setResizeMode]);
  const panelWidth = layout.panelWidth;
  const effectiveSidebarWidth = responsive.sidebarWidth;

  const narrow = responsive.narrow;
  const toggleSidebar = useCallback(() => {
    if (narrow) setSidebarPeek((p) => !p);
    else void updateLayout({ sidebarCollapsed: !useSettings.getState().layout.sidebarCollapsed });
  }, [narrow, updateLayout]);

  const handleSidebarResize = useCallback(
    (delta: number) => {
      const current = useSettings.getState().layout.sidebarWidth;
      void updateLayout(
        { sidebarWidth: Math.max(SIDEBAR_WIDTH_MIN, Math.min(SIDEBAR_WIDTH_MAX, current + delta)) },
        { debounce: true },
      );
    },
    [updateLayout],
  );

  const handlePanelResize = useCallback(
    // The handle sits on the panel's left edge, so a positive (rightward)
    // delta shrinks it — same sign flip for mouse drag and the keyboard's
    // ArrowRight/ArrowLeft step.
    (delta: number) => {
      const current = useSettings.getState().layout.panelWidth;
      void updateLayout(
        { panelWidth: Math.max(PANEL_WIDTH_MIN, Math.min(getPanelWidthMax(), current - delta)) },
        { debounce: true },
      );
    },
    [updateLayout],
  );

  // Swapping credentials for a workspace's account changes the shared identity
  // for every process on that host — warn before launching (or re-launching)
  // when doing so would displace an account another live session there is
  // relying on. See docs/superpowers/specs/2026-07-16-claude-account-switch-design.md.
  const launchAgentSession = useCallback(
    async (wsId: string, opts?: LaunchOptions) => {
      const ws = workspaces.find((w) => w.id === wsId);
      if (!ws) return;
      const hostKey = hostKeyFor(ws.remoteHost);
      const proceed = await confirmAccountSwitchIfNeeded({
        hostKey,
        targetAccountId: ws.accountId,
        hostActiveAccount,
        // Exclude this workspace: every session in it shares the workspace's single accountId, so there's no intra-workspace identity conflict to warn about — only other workspaces on the same host could be affected.
        // Read layouts fresh via getState() rather than closing over the reactive
        // `layouts` value — that value's identity changes on every PTY event in
        // every open workspace, and closing over it here would make this callback
        // (passed down to every WorkspacePaneLayer) change identity just as often,
        // defeating that component's React.memo.
        hasLiveSessionsOnHost: hasLiveAgentSessionsOnHost(workspaces, useWorkspaces.getState().layouts, hostKey, wsId),
        confirm: confirmAccountSwitch,
      });
      if (!proceed) return;
      if (opts) addSession(wsId, opts);
      else addSession(wsId);
    },
    [workspaces, hostActiveAccount, confirmAccountSwitch, addSession],
  );

  // Opens a freshly created workspace and starts a session in it — shared by
  // ProjectScreen's "Launch" button, NewWorkspaceDialog's Launch (which also
  // passes its one-shot launch options) and the Dashboard's cold-start "Open
  // a folder" flow below. Calls the addSession store action directly rather
  // than launchAgentSession — that callback resolves the workspace from the
  // reactive `workspaces` array closed over at render time, which is stale
  // for a workspace createWorkspace() just added in this same handler.
  // Order matters: handleOpenWorkspace synchronously calls the workspace
  // store's open(), which seeds layouts[id] — addSession needs that layout
  // entry to exist or it silently no-ops.
  const launchNewWorkspace = useCallback(
    (id: string, opts?: LaunchOptions) => {
      handleOpenWorkspace(id);
      addSession(id, opts);
    },
    [handleOpenWorkspace, addSession],
  );

  // First-run/cold-start: skip naming a project and adding a folder as
  // separate steps — pick a folder, find-or-create its project, and launch it.
  const handleOpenFolder = useCallback(async (agentId: AgentId = defaultAgentId) => {
    try {
      const id = await openFolderAsWorkspace(agentId, createWorkspace);
      if (!id) return;
      launchNewWorkspace(id);
    } catch {
      toast.error("Couldn't open folder");
    }
  }, [defaultAgentId, createWorkspace, launchNewWorkspace]);

  const handleOpenRemoteFolder = useCallback(
    (host: string, folder: string, agentId: AgentId) =>
      launchRemoteFolderAsWorkspace(folder, host, agentId, createWorkspace, launchNewWorkspace),
    [createWorkspace, launchNewWorkspace],
  );
  const togglePanel = useCallback(() => {
    if (panelFits) setPanelCollapsed((c) => !c);
    else setPanelPeek((p) => !p);
  }, [panelFits, setPanelCollapsed]);
  const panelOverlayOpen = isWorkbenchSpace && isWorkspaceView && responsive.panelMode === "overlay";
  const panelOverlayRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panelOverlayOpen) panelOverlayRef.current?.focus();
  }, [panelOverlayOpen]);
  const closePanelOverlay = useCallback(() => setPanelPeek(false), []);
  const handlePanelOverlayKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setPanelPeek(false);
      focusActiveTerminalIfWorkspace(true);
    },
    [focusActiveTerminalIfWorkspace],
  );
  const openPanelTab = useCallback(
    (tab: "diff" | "files") => {
      if (!activeId) return;
      revealWorkspacePanelTab(activeId, tab);
    },
    [activeId],
  );

  const handleShortcut = useGlobalShortcuts({
    activeId,
    isWorkbenchSpace,
    canLaunchHere: isWorkspaceView,
    sidebarRail: sidebarCollapsed,
    addSession: launchAgentSession,
    addTerminalSession,
    goToDashboard,
    openSettings,
    openWorkspace: handleOpenWorkspace,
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
  });

  // Restore terminal focus whenever the active workspace or active session changes.
  // Workspaces switch via CSS visibility (not unmount), so xterm loses focus silently.
  // Also re-focus when the native window regains focus (alt-tab, OS-level switch).
  // window.addEventListener("focus") is unreliable in WebView2 — use the Tauri API instead.
  // Skipped outside the workspace view (e.g. the Dashboard overlay) — the active
  // workspace's terminal stays mounted behind it, but shouldn't steal focus.
  useEffect(() => {
    if (!activeId || !activeSessionId || !isWorkspaceView) return;

    const focusActiveTerminal = () => {
      focusActivePane(activeSessionId);
    };

    focusActiveTerminal();

    let unlisten: (() => void) | undefined;
    let disposed = false;
    getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => { if (focused) focusActiveTerminal(); })
      .then((fn) => {
        unlisten = fn;
        // Cleanup may run before this registration promise resolves; invoke the
        // freshly-resolved unlisten immediately so no listener leaks.
        if (disposed) fn();
      });

    return () => { disposed = true; unlisten?.(); };
  }, [activeId, activeSessionId, isWorkspaceView]);

  // Keep the native window title in sync with whatever's currently shown —
  // the active session by default, or the Settings/Project/Dashboard page
  // when one of those is the current mainView.
  useEffect(() => {
    const win = getCurrentWindow();
    if (mainView.kind === "settings") {
      void win.setTitle("Settings — Atelier");
      return;
    }
    if (mainView.kind === "project") {
      void win.setTitle(viewingProject ? `${viewingProject.name} — Atelier` : "Atelier");
      return;
    }
    if (mainView.kind === "dashboard") {
      void win.setTitle("Atelier");
      return;
    }
    if (mainView.kind === "usage") {
      void win.setTitle("Usage — Atelier");
      return;
    }
    if (!activeWorkspace || !activeLayout) {
      void win.setTitle("Atelier");
      return;
    }
    const leaves = collectLeaves(activeLayout.root);
    const activeLeaf = leaves.find((l) => l.session.sessionId === activeLayout.activeSessionId);
    if (!activeLeaf) {
      void win.setTitle(activeWorkspace.name + " — Atelier");
      return;
    }
    const activeSession = activeLeaf.session;
    const label = sessionLabel(activeSession, leaves.indexOf(activeLeaf));
    const statusSuffix =
      activeSession.status === "blocked"
        ? " [!]"
        : activeSession.status === "exited"
        ? " [exited]"
        : "";
    void win.setTitle(`${label}${statusSuffix} · ${activeWorkspace.name}`);
  }, [mainView, viewingProject, activeWorkspace, activeLayout]);

  useTrayLifecycle(layouts, confirmQuit);
  useTraySync(workspaces, layouts, jumpToSession);

  const sensors = useSensors(
    useSensor(PointerSensor, SENSOR_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_SENSOR_OPTIONS),
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!over || active.id === over.id || !activeId) return;
      const translated = active.rect.current.translated;
      if (!translated) return;
      const zone = computeDropZone(over.rect, translated);
      dropSession(activeId, String(active.id), String(over.id), zone);
    },
    [activeId, dropSession],
  );

  const withActiveWorkspace = (fn: (wsId: string) => void) => () => {
    if (activeId) fn(activeId);
  };
  const withFocusedSession = (fn: (wsId: string, sessionId: string) => void) => () => {
    if (activeId && activeSessionId) fn(activeId, activeSessionId);
  };
  const closeFocusedPaneFromPalette = withFocusedSession((wsId, sessionId) => {
    const session = activeLayout?.root
      ? collectLeaves(activeLayout.root).find((l) => l.session.sessionId === sessionId)?.session
      : undefined;
    if (!session) return;
    requestClosePane(session.status, () => {
      setFullscreenSessionId((cur) => (cur === sessionId ? undefined : cur));
      closeSession(wsId, sessionId);
    });
  });

  // Narrowed once so the workspace-only toolbar bits below share a single
  // "are we in workspace view, with a workspace" check instead of repeating
  // `mainView.kind === "workspace" && activeWorkspace` at each call site.
  const toolbarWorkspace = mainView.kind === "workspace" ? activeWorkspace : undefined;

  const canReorganizeLayout = !!activeLayout && collectLeaves(activeLayout.root).length > 1;

  return (
    <TooltipProvider>
    <main className="flex h-screen flex-col bg-background">
      <header data-tauri-drag-region className="flex h-10 shrink-0 items-center justify-between border-b border-border bg-card/60 px-4">
        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                size="lg"
                icon={sidebarCollapsed ? PanelLeftOpen : PanelLeftClose}
                label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={toggleSidebar}
              />
            </TooltipTrigger>
            <TooltipContent>{sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                size="lg"
                icon={LayoutDashboard}
                label="Dashboard"
                active={isDashboardView}
                onClick={goToDashboard}
              />
            </TooltipTrigger>
            <TooltipContent>{withShortcut("Dashboard", "dashboard")}</TooltipContent>
          </Tooltip>
          <div className="flex items-center gap-1.5 border-l border-border/60 pl-1.5">
            <button
              type="button"
              aria-label="Atelier, go to Dashboard"
              onClick={goToDashboard}
              className="rounded-sm font-mono text-micro font-semibold tracking-[0.25em] uppercase hover:opacity-80 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              style={{ color: "var(--primary-dim)" }}
            >
              ATELIER
            </button>
            {import.meta.env.DEV && (
              <span
                className="rounded-md px-1 font-mono text-micro font-semibold tracking-[0.15em] uppercase"
                style={{ background: "var(--primary-glow)", color: "var(--primary)" }}
              >
                DEV
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {blockedSessionCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={focusNextBlockedSession}
                  className={cn(ATTENTION_BUTTON_CLASSES, "rounded-full px-2 py-0.5")}
                >
                  {blockedPosition
                    ? `Needs you · ${blockedPosition.index}/${blockedPosition.total}`
                    : blockedSessionLabel(blockedSessionCount)}
                </button>
              </TooltipTrigger>
              <TooltipContent>{withShortcut("Jump to the next session that needs you", "next-blocked")}</TooltipContent>
            </Tooltip>
          )}
          <UsageWarningBadge indicator={usageWarning} onClick={openUsage} />
          <NotificationCenter />
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                size="lg"
                icon={Settings}
                label="Settings"
                dot={hasNewVersion}
                active={mainView.kind === "settings"}
                onClick={() => openSettings()}
              />
            </TooltipTrigger>
            <TooltipContent>{withShortcut("Settings", "settings")}{hasNewVersion ? ` — what's new in v${currentVersion}` : ""}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                size="lg"
                icon={CircleHelp}
                label="Keyboard shortcuts"
                onClick={() => setShortcutsOpen(true)}
              />
            </TooltipTrigger>
            <TooltipContent>{withShortcut("Keyboard shortcuts", "show-shortcuts")}</TooltipContent>
          </Tooltip>
          <div className="ml-1 border-l border-border/60 pl-1">
            <WindowControls />
          </div>
        </div>
      </header>

      <div ref={layoutRowRef} className="flex flex-1 overflow-hidden">
        <Sidebar
          onNewWorkspace={() => setNewWorkspaceOpen(true)}
          onOpenWorkspace={handleOpenWorkspace}
          width={effectiveSidebarWidth}
          collapsed={sidebarCollapsed}
          onOpenProject={openProject}
          blockedSessionCount={blockedSessionCount}
          onGoToNextBlocked={focusNextBlockedSession}
          isWorkspaceView={isWorkspaceView}
        />
        {!sidebarCollapsed && (
          <ResizeHandle
            onResize={handleSidebarResize}
            value={effectiveSidebarWidth}
            min={SIDEBAR_WIDTH_MIN}
            max={SIDEBAR_WIDTH_MAX}
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {breadcrumbSegments.length > 0 && (
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-card/40 px-4">
            <div className="flex min-w-0 items-center gap-3">
              <Breadcrumb segments={breadcrumbSegments} />
              {toolbarWorkspace && (
                <span className="hidden items-center gap-1 text-subtle-foreground sm:flex">
                  <span aria-hidden="true">
                    <MachineIndicator host={toolbarWorkspace.remoteHost} className="size-3 shrink-0" />
                  </span>
                  <span className="font-mono text-micro">{toolbarWorkspace.remoteHost ?? "local"}</span>
                </span>
              )}
            </div>

            {toolbarWorkspace && (
            <div className="flex shrink-0 items-center gap-1.5" data-testid="workspace-toolbar">
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton size="lg" icon={FolderPlus} label={NEW_WORKSPACE_ACTION} onClick={() => setNewWorkspaceOpen(true)} />
                </TooltipTrigger>
                <TooltipContent>{NEW_WORKSPACE_LABEL}</TooltipContent>
              </Tooltip>
              {activeLayout && (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        size="lg"
                        icon={SquareTerminal}
                        label="New terminal"
                        onClick={() => activeId && addTerminalSession(activeId)}
                      />
                    </TooltipTrigger>
                    <TooltipContent>{withShortcut("New terminal", "new-terminal-session")}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        size="lg"
                        icon={Plus}
                        label="New agent session"
                        onClick={() => activeId && void launchAgentSession(activeId)}
                      />
                    </TooltipTrigger>
                    <TooltipContent>{withShortcut("New agent session", "new-agent-session")}</TooltipContent>
                  </Tooltip>
                  {activeId && (
                    <LaunchPopover
                      agentId={toolbarWorkspace.agentId}
                      defaults={resolveInheritedLaunchDefaults(
                        globalLaunchDefaults,
                        activeWorkspaceProject?.launchDefaults,
                        toolbarWorkspace.launchDefaults,
                      )}
                      onLaunch={(opts) => void launchAgentSession(activeId, opts)}
                      onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                    />
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        size="lg"
                        icon={Globe}
                        label="Open browser pane"
                        onClick={() => {
                          if (!activeId) return;
                          revealWorkspacePanelTab(activeId, "preview");
                          openPreviewPane(activeId);
                        }}
                      />
                    </TooltipTrigger>
                    <TooltipContent>Open browser pane</TooltipContent>
                  </Tooltip>
                  {canReorganizeLayout && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <IconButton
                          size="lg"
                          icon={LayoutGrid}
                          label="Reorganize panes"
                          onClick={withActiveWorkspace(reorganizeLayout)}
                        />
                      </TooltipTrigger>
                      <TooltipContent>Reorganize panes into a grid</TooltipContent>
                    </Tooltip>
                  )}
                </>
              )}
              <WorkspaceSettingsButton
                workspace={toolbarWorkspace}
                icon={MoreHorizontal}
                label="Workspace actions"
                tooltip="Workspace actions"
              />
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton
                    size="lg"
                    icon={panelHidden ? PanelRightOpen : PanelRightClose}
                    label={panelHidden ? "Show panel" : "Hide panel"}
                    onClick={togglePanel}
                  />
                </TooltipTrigger>
                <TooltipContent>{withShortcut(panelHidden ? "Show panel" : "Hide panel", "toggle-panel")}</TooltipContent>
              </Tooltip>
            </div>
            )}
          </div>
        )}

        <div className="relative flex flex-1 overflow-hidden">
        <section
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden"
          onPointerDown={panelOverlayOpen ? closePanelOverlay : undefined}
        >
          {/* terminal area */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-background">
            {!loaded ? (
              <LoadingState className="h-full w-full justify-center" />
            ) : (
              <>
                {mainView.kind === "settings" && (
                  <SettingsScreen
                    onClose={() => { closeMainView(); focusActiveTerminalIfWorkspace(true); }}
                    activeTab={mainView.tab}
                    onTabChange={goToSettingsTab}
                  />
                )}

                {mainView.kind === "project" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <ProjectScreen
                      key={mainView.projectId}
                      projectId={mainView.projectId}
                      onClose={leaveToPreviousView}
                      onBackToDashboard={goToDashboard}
                      onOpenWorkspace={handleOpenWorkspace}
                      onLaunchWorkspace={launchNewWorkspace}
                    />
                  </div>
                )}

                {/*
                 * Overlaid rather than swapped in for the workspace view —
                 * leaves the active workspace's pane tree mounted behind it, so
                 * a glance at the dashboard doesn't cost a terminal rebuild.
                 * Falls back to the dashboard when there's no active workspace
                 * at all, but only in the plain workspace view — not on top of
                 * Settings/Project, which own the screen while they're open.
                 */}
                {isDashboardView && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <Dashboard
                      onClose={closeDashboard}
                      onOpenProject={openProject}
                      onOpenFolder={(agentId) => void handleOpenFolder(agentId)}
                      onOpenRemoteFolder={(host, folder, agentId) => void handleOpenRemoteFolder(host, folder, agentId)}
                      onAddSshHost={() => openSettings("machines")}
                    />
                  </div>
                )}

                {mainView.kind === "usage" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <UsageView onClose={leaveToPreviousView} />
                  </div>
                )}

                {/*
                 * Only the active workspace's pane tree is mounted — switching
                 * to a different workspace fully unmounts SessionPane/Terminal
                 * (xterm, WebGL, ResizeObserver, dnd-kit, Tauri listeners) for
                 * every other workspace ever opened, rather than leaving them
                 * alive forever behind visibility:hidden. The underlying Rust
                 * PTY keeps running regardless (see usePtySession's
                 * attach-not-respawn logic); switching back remounts and
                 * reattaches to it, replaying scrollback into the fresh xterm
                 * instance.
                 */}
                {resizeMode && activeLayout && isWorkspaceView && (
                  <div
                    className="pointer-events-none absolute left-3 top-3 z-[100] flex items-center gap-1.5 rounded-md bg-card/95 px-2 py-1 font-mono text-micro tracking-widest shadow-[var(--elevation-2)] backdrop-blur-sm"
                    style={{
                      color: "var(--primary)",
                    }}
                  >
                    <span
                      className="inline-block size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: "var(--primary)", boxShadow: "0 0 4px var(--primary-glow)" }}
                    />
                    RESIZE MODE · h/l width · j/k height · esc exit
                  </div>
                )}

                {/*
                 * inert while an overlay is up: the pane tree stays mounted
                 * behind Settings/Project/Dashboard (that's the whole point),
                 * but without this it's still fully tabbable and click-through
                 * to pointer-events, and any focus() call elsewhere (e.g.
                 * SessionPane's permission-gate re-focus) can silently hand
                 * keyboard focus back to the hidden terminal — reopening the
                 * exact "keystrokes vanish into an invisible PTY" bug the
                 * one-shot blur above only closes for the instant of the
                 * transition itself.
                 */}
                <div inert={!isWorkspaceView} data-testid="pane-tree-container">
                  {activeId && layouts[activeId] && (() => {
                    const wsId = activeId;
                    const layout = layouts[wsId];
                    const ws = workspaces.find((w) => w.id === wsId);
                    if (!ws) return null;
                    return (
                      <WorkspacePaneLayer
                        key={wsId}
                        wsId={wsId}
                        ws={ws}
                        layout={layout}
                        isActiveWs={true}
                        fullscreenSessionId={fullscreenSessionId}
                        setFullscreenSessionId={setFullscreenSessionId}
                        sensors={sensors}
                        handleDragEnd={handleDragEnd}
                        launchAgentSession={launchAgentSession}
                        handleShortcut={handleShortcut}
                      />
                    );
                  })()}
                </div>
              </>
            )}
          </div>

            <StatusBar
              hidden={!isWorkspaceView || isDashboardView}
              sessionCount={activeLayout ? collectLeaves(activeLayout.root).length : 0}
              activeModel={activeSessionModel}
              activeIdentity={activeIdentity}
              sessionStats={activeSessionStats}
              sessionWorking={focusedSession?.status === "working"}
            />

          </div>
        </section>

        {isWorkbenchSpace && !panelHidden && isWorkspaceView && (() => {
          const panel = (
            <ErrorBoundary label="Panel error">
              <WorkspacePanel
                workspaceId={activeWorkspace.id}
                folder={activeWorkspace.folder}
                folders={activeWorkspace.folders}
                remoteHost={activeWorkspace.remoteHost}
                width={panelWidth}
                onRunScript={(spec) => { if (activeId) runScript(activeId, spec); }}
                onRunLog={(spec) => { if (activeId) addLogSession(activeId, spec); }}
              />
            </ErrorBoundary>
          );
          return responsive.panelMode === "overlay" ? (
            // The rule's dialog exemption only matches the <dialog> element, not role="dialog".
            // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
            <div
              ref={panelOverlayRef}
              role="dialog"
              aria-label="Workspace panel"
              tabIndex={-1}
              onKeyDown={handlePanelOverlayKeyDown}
              data-testid="panel-overlay"
              className="absolute inset-y-0 right-0 z-30 flex max-w-full overflow-hidden border-l border-border bg-card shadow-[var(--elevation-2)]"
            >
              {panel}
            </div>
          ) : (
            <>
              <ResizeHandle
                onResize={handlePanelResize}
                value={panelWidth}
                min={PANEL_WIDTH_MIN}
                max={getPanelWidthMax()}
              />
              {panel}
            </>
          );
        })()}
        </div>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        initialQuery={paletteInitialQuery}
        onClose={() => { setPaletteOpen(false); focusActiveTerminalIfWorkspace(isWorkspaceView); }}
        onSelectWorkspace={(id) => { handleOpenWorkspace(id); setPaletteOpen(false); }}
        onOpenDashboard={() => { goToDashboard(); setPaletteOpen(false); }}
        onOpenUsage={() => { openUsage(); setPaletteOpen(false); }}
        onOpenSettings={(tab) => { openSettings(tab); setPaletteOpen(false); }}
        onOpenProject={(id) => { openProject(id); setPaletteOpen(false); }}
        onShowShortcuts={() => { setShortcutsOpen(true); setPaletteOpen(false); }}
        onNewWorkspace={() => setNewWorkspaceOpen(true)}
        sessionActionsEnabled={isWorkbenchSpace && !!activeId}
        hasFocusedSession={!!activeSessionId}
        activeWorkspace={activeWorkspace}
        onNewTerminalSession={withActiveWorkspace(addTerminalSession)}
        onNewAgentSession={withActiveWorkspace((id) => void launchAgentSession(id))}
        onSplitHorizontal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "horizontal", "agent"))}
        onSplitVertical={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "vertical", "agent"))}
        onSplitHorizontalTerminal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "horizontal", "terminal"))}
        onSplitVerticalTerminal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "vertical", "terminal"))}
        onCloseFocusedPane={closeFocusedPaneFromPalette}
        onReorganizeLayout={withActiveWorkspace(reorganizeLayout)}
        canReorganizeLayout={canReorganizeLayout}
        blockedSessionCount={blockedSessionCount}
        onGoToNextBlocked={focusNextBlockedSession}
      />
      <NewWorkspaceDialog open={newWorkspaceOpen} onOpenChange={setNewWorkspaceOpen} onLaunch={launchNewWorkspace} />
      <ShortcutsModal open={shortcutsOpen} onClose={() => { setShortcutsOpen(false); focusActiveTerminalIfWorkspace(isWorkspaceView); }} />
      {quitConfirmDialogJsx}
      {closePaneConfirmDialogJsx}
      {accountSwitchConfirmDialogJsx}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        <span key={announcementId}>{announcement}</span>
      </div>
      <Toaster position="bottom-right" />
    </main>
    </TooltipProvider>
  );
}

export default App;
