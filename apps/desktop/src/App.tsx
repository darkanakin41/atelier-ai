import { useEffect, useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Plus, SquareTerminal, PanelRightClose, PanelRightOpen, PanelLeftClose, PanelLeftOpen, LayoutDashboard, CircleHelp, Globe, Settings, MoreHorizontal, LayoutGrid, FolderPlus, GitCompare, Activity, Server } from "lucide-react";
import { toast } from "sonner";
import { IconButton } from "@/components/atoms/IconButton";
import { Toaster } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { WorkspaceSettingsButton } from "@/components/molecules/WorkspaceSettingsButton";
import type { WorkspaceMenuAction } from "@/components/molecules/WorkspaceContextMenu";
import { Sidebar } from "@/components/Sidebar";
import { cn } from "@/lib/utils";
import { ATTENTION_BUTTON_CLASSES } from "@/lib/attentionButtonClasses";
import { WorkspacePanel } from "@/components/WorkspacePanel";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { useThemeVars } from "@/lib/useThemeVars";
import { closePane } from "@/lib/closePane";
import { collectLeaves, findLeaf, resolveActiveModel } from "@/lib/paneTree";
import { statsSessionId } from "@/lib/sessionStats";
import { sessionAgentId } from "@/lib/sessionAgent";
import { useSessionStats } from "@/store/sessionStats";
import { WorkspacePaneLayer } from "@/components/organisms/WorkspacePaneLayer";
import { computeDropZone } from "@/lib/dropZone";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { takeFinishedSession, type FinishedSession } from "@/lib/finishedSessions";
import { PANEL_REVEAL_EVENT, revealWorkspacePanelTab, type PanelRevealDetail } from "@/lib/workspacePanelTab";
import { activeWorkspaceRoot } from "@/lib/workspaceRoots";
import { FinishWorktreeView } from "@/components/organisms/FinishWorktreeView";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { LoadingState } from "@/components/atoms/LoadingState";
import { BootRecovery } from "@/components/organisms/BootRecovery";
import { Dashboard } from "@/components/organisms/Dashboard";
import { SettingsScreen } from "@/components/organisms/SettingsScreen";
import { ProjectScreen } from "@/components/organisms/ProjectScreen";
import { UsageView } from "@/components/organisms/UsageView";
import { CommandPalette } from "@/components/organisms/CommandPalette";
import { AttentionQueue } from "@/components/organisms/AttentionQueue";
import { MachinesScreen } from "@/components/organisms/MachinesScreen";
import { WorkspaceCompare } from "@/components/organisms/WorkspaceCompare";
import { ShortcutsModal } from "@/components/organisms/ShortcutsModal";
import { WhatsNewDialog } from "@/components/organisms/WhatsNewDialog";
import { NewWorkspaceDialog } from "@/components/organisms/NewWorkspaceDialog";
import { NotificationCenter } from "@/components/organisms/NotificationCenter";
import { useConfirm } from "@/lib/useConfirm";
import { LaunchPopover } from "@/components/molecules/LaunchPopover";
import { NewSessionSplitButton } from "@/components/molecules/NewSessionSplitButton";
import { Breadcrumb } from "@/components/molecules/Breadcrumb";
import { UpdateNotice } from "@/components/molecules/UpdateNotice";
import { useUsageWarning } from "@/lib/useUsageWarning";
import { needsYouCountAfterFall } from "@/lib/notifications";
import { useNotificationWatcher } from "@/lib/useNotificationWatcher";
import { useProjectCheckWatcher } from "@/lib/useProjectCheckWatcher";
import { useSharedChangeChecks } from "@/lib/useSharedChangeChecks";
import { useGlobalStatusListener } from "@/lib/globalStatusListener";
import { useGlobalExitListener } from "@/lib/globalExitListener";
import { useResizeMode } from "@/lib/useResizeMode";
import { useWorkspaceScopedLayoutField } from "@/lib/useWorkspaceScopedLayoutField";
import { getPanelWidthMax } from "@/lib/panelWidth";
import { useElementWidth } from "@/lib/useElementWidth";
import { REVIEW_FULL_WINDOW_BELOW, SIDEBAR_WIDTH_MIN, resolveFullWindowReview, resolveResponsiveLayout } from "@/lib/responsiveLayout";
import { useAppBootstrap } from "@/lib/useAppBootstrap";
import { useUpdateChecks } from "@/lib/useUpdateChecks";
import { useInstallUpdate } from "@/lib/useInstallUpdate";
import { useWhatsNew } from "@/lib/useWhatsNew";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";
import { buildAttentionQueueItems } from "@/lib/attentionQueueData";
import { buildAttentionHandoffPrompt } from "@/lib/attentionHandoff";
import { attentionKey, isSnoozeActive, DEFAULT_ATTENTION_SNOOZE_MINUTES, useAttentionSnooze } from "@/store/attentionSnooze";
import type { FullWindowReview } from "@/lib/useReviewMode";
import { jumpAndFocusSession } from "@/lib/jumpAndFocusSession";
import { selectAttentionAt, selectedAttentionIndex, type AttentionQueueItem, type AttentionSelection } from "@/lib/attentionQueue";
import { formatAdded } from "@/lib/gitDiff";
import { useWorkspaceGitSummary } from "@/store/workspaceGitSummary";
import { answerPrompt, readTerminalTranscript } from "@/lib/terminalBufferRegistry";
import type { AttentionAnswer } from "@/lib/attentionApproval";
import { toastAnswerRefused } from "@/lib/toastAnswerRefused";
import { withShortcut } from "@/lib/shortcuts";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import { useTraySync } from "@/lib/useTraySync";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { sessionLabel } from "@/lib/sessionLabel";
import { NEEDS_YOU, blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { computeBreadcrumbSegments, isSameMainView, type MainView } from "@/lib/breadcrumbSegments";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { StatusBar } from "@/components/atoms/StatusBar";
import { useWorkspaces, useActiveWorkspace, useActiveLayout, useBlockedSessionCount, collectBlockedQueue } from "@/store/workspaces";
import { useAnnouncer } from "@/store/announcer";
import { useProjects } from "@/store/projects";
import { resolveInheritedLaunchDefaults } from "@/lib/resolveInheritedConfig";
import { useSettings } from "@/store/settings";
import { useHostProfiles } from "@/store/claudeAccounts";
import { findProfile, hostKeyFor } from "@/lib/claudeProfiles";
import { openFolderAsWorkspace, launchRemoteFolderAsWorkspace, NEW_WORKSPACE_ACTION, NEW_WORKSPACE_LABEL } from "@/lib/openFolderWorkspace";
import { focusActivePane, focusPaneOnceUncovered, setPanesCovered } from "@/lib/paneFocusRegistry";
import { touchRecentWorkspace } from "@/lib/recentWorkspaces";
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

// Shared by every non-workspace main view (Dashboard, Project, Usage,
// Settings) — all sit above the workspace pane tree at the same layer.
const MAIN_VIEW_OVERLAY_CLASSNAME = "absolute inset-0 z-40 bg-background";

type ToolbarAction = WorkspaceMenuAction & { tooltip: string };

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
  useSharedChangeChecks();
  useProjectCheckWatcher();
  useGlobalStatusListener();
  useGlobalExitListener();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const loaded = useWorkspaces((s) => s.loaded);
  const loadError = useWorkspaces((s) => s.loadError);
  const loadWorkspaces = useWorkspaces((s) => s.load);
  const addSession = useWorkspaces((s) => s.addSession);
  const addTerminalSession = useWorkspaces((s) => s.addTerminalSession);
  const splitPane = useWorkspaces((s) => s.splitPane);
  const reorganizeLayout = useWorkspaces((s) => s.reorganizeLayout);
  const dropSession = useWorkspaces((s) => s.dropSession);
  const openWorkspace = useWorkspaces((s) => s.open);
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const stepResize = useWorkspaces((s) => s.stepResize);
  const focusAdjacentPane = useWorkspaces((s) => s.focusAdjacentPane);
  const focusNextBlockedSessionRaw = useWorkspaces((s) => s.focusNextBlockedSession);
  const focusPreviousBlockedSessionRaw = useWorkspaces((s) => s.focusPreviousBlockedSession);
  const jumpToSession = useWorkspaces((s) => s.jumpToSession);
  const flagSession = useWorkspaces((s) => s.flagSession);
  const muteSession = useWorkspaces((s) => s.muteSession);
  const createWorkspace = useWorkspaces((s) => s.create);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const globalLaunchDefaults = useSettings((s) => s.defaultLaunchOptions);
  const lastSeenVersion = useSettings((s) => s.lastSeenVersion);
  const blockedSessionCount = useBlockedSessionCount();
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;
  const hasNewVersion = !!currentVersion && lastSeenVersion !== currentVersion;

  // Only a falling count is spoken here: useNotificationWatcher already names
  // each agent that starts to need you. Routed through the app-level announcer
  // because the pill leaves the DOM with the last blocked session.
  const announcedForRef = useRef({ workspaces, layouts });
  useEffect(() => {
    const count = needsYouCountAfterFall(announcedForRef.current, { workspaces, layouts });
    announcedForRef.current = { workspaces, layouts };
    if (count === undefined) return;
    useAnnouncer.getState().announce(count > 0 ? blockedSessionLabel(count) : "No sessions need you");
  }, [workspaces, layouts]);

  const activeWorkspace = useActiveWorkspace();
  const activeLayout = useActiveLayout();
  const activeSessionId = activeLayout?.activeSessionId;
  const isWorkbenchSpace = !!activeWorkspace;
  const [recentWorkspaceIds, setRecentWorkspaceIds] = useState<string[]>([]);
  if (activeId && recentWorkspaceIds[0] !== activeId) {
    setRecentWorkspaceIds(touchRecentWorkspace(recentWorkspaceIds.filter((id) => layouts[id]), activeId));
  }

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
  const [closeAskedIn, setCloseAskedIn] = useState<string>();
  const { requestClose, confirmDialogJsx: closePaneConfirmDialogJsx } = useConfirmedPaneClose(closeAskedIn === activeId);
  const requestClosePane = useCallback<typeof requestClose>((status, onConfirmedClose) => {
    setCloseAskedIn(activeId);
    requestClose(status, onConfirmedClose);
  }, [activeId, requestClose]);
  useUpdateChecks();
  const { requestInstall: requestUpdateInstall, confirmDialogJsx: updateConfirmDialogJsx } = useInstallUpdate();
  const whatsNew = useWhatsNew(CHANGELOG_ENTRIES);
  const activeProfiles = useHostProfiles(activeWorkspace?.remoteHost);

  const allProjects = useProjects((s) => s.projects);
  const gitSummary = useWorkspaceGitSummary((s) => (activeId ? s.byWorkspace[activeId] : undefined));
  const gitByWorkspace = useWorkspaceGitSummary((s) => s.byWorkspace);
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
  const activeStatsId = focusedSession && activeWorkspace ? statsSessionId(focusedSession, sessionAgentId(focusedSession, activeWorkspace.agentId)) : undefined;
  const activeAccountLabel = activeStatsId ? findProfile(activeProfiles, focusedSession?.launchOptions?.accountId)?.label : undefined;
  const activeIdentity = activeAccountLabel ? `${activeAccountLabel}@${hostKeyFor(activeWorkspace?.remoteHost)}` : undefined;
  const activeSessionStats = useSessionStats((s) => (activeStatsId ? s.byId[activeStatsId] : undefined));
  const allStatsById = useSessionStats((s) => s.byId);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteInitialQuery, setPaletteInitialQuery] = useState<string | undefined>(undefined);
  const [attentionSelection, setAttentionSelection] = useState<AttentionSelection | null>(null);
  const [attentionClock, setAttentionClock] = useState(() => Date.now());
  const snoozedUntil = useAttentionSnooze((s) => s.snoozedUntil);
  const snoozedCapturedAt = useAttentionSnooze((s) => s.snoozedCapturedAt);
  const snoozeAttention = useAttentionSnooze((s) => s.snooze);
  const clearAttentionSnooze = useAttentionSnooze((s) => s.clear);

  const attentionCapturedAt = useCallback(
    (workspaceId: string, sessionId: string) => {
      const root = layouts[workspaceId]?.root;
      if (!root) return undefined;
      return collectLeaves(root).find((leaf) => leaf.session.sessionId === sessionId)?.session.attention
        ?.capturedAt;
    },
    [layouts],
  );

  const allAttentionItems = useMemo(
    () =>
      buildAttentionQueueItems(workspaces, layouts, allProjects, attentionClock, {
        statsById: allStatsById,
        gitByWorkspace,
        transcriptFor: readTerminalTranscript,
      }),
    [workspaces, layouts, allProjects, allStatsById, gitByWorkspace, attentionClock],
  );
  const snoozedAttentionItems = useMemo(
    () =>
      allAttentionItems
        .flatMap((item) => {
          const key = attentionKey(item.workspaceId, item.sessionId);
          const active = isSnoozeActive({
            until: snoozedUntil[key],
            snoozedCapturedAt: snoozedCapturedAt[key],
            capturedAt: attentionCapturedAt(item.workspaceId, item.sessionId),
            now: attentionClock,
          });
          return active ? [{ item, until: snoozedUntil[key] }] : [];
        })
        .sort((a, b) => a.until - b.until),
    [allAttentionItems, snoozedUntil, snoozedCapturedAt, attentionClock, attentionCapturedAt],
  );
  const snoozedAttentionKeys = useMemo(
    () => new Set(snoozedAttentionItems.map(({ item }) => attentionKey(item.workspaceId, item.sessionId))),
    [snoozedAttentionItems],
  );
  const attentionItems = useMemo(
    () =>
      allAttentionItems.filter(
        (item) => !snoozedAttentionKeys.has(attentionKey(item.workspaceId, item.sessionId)),
      ),
    [allAttentionItems, snoozedAttentionKeys],
  );
  const snoozedAttentionCount = snoozedAttentionItems.length;
  const attentionIndex = selectedAttentionIndex(attentionItems, attentionSelection);
  const selectAttentionItem = useCallback(
    (index: number) => setAttentionSelection((current) => selectAttentionAt(attentionItems, index, current)),
    [attentionItems],
  );
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [newWorkspaceContext, setNewWorkspaceContext] = useState<{ projectId?: string; host?: string }>({});
  const openNewWorkspace = useCallback((context: { projectId?: string; host?: string } = {}) => {
    // A global launch pre-fills the current project/machine; an explicit
    // context (machine card) always wins.
    const hasContext = context.projectId !== undefined || context.host !== undefined;
    setNewWorkspaceContext(
      hasContext ? context : { projectId: activeWorkspace?.projectId, host: activeWorkspace?.remoteHost },
    );
    setNewWorkspaceOpen(true);
  }, [activeWorkspace?.projectId, activeWorkspace?.remoteHost]);
  const [headerRef, headerWidth] = useElementWidth<HTMLElement>();
  // Two rows below 1200px so the wordmark, breadcrumb and window controls stop
  // fighting over the same pixels; measured on the header rather than the
  // window so it also degrades correctly when the sidebar takes its share.
  // The header itself must have no padding: it would change the measured width
  // with the layout, and the two would alternate for ever.
  const compactHeader = headerWidth !== null && headerWidth < 1200;
  const focusSidebar = useCallback(() => window.dispatchEvent(new Event("focus-sidebar")), []);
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
  const [panelPeekWorkspaceId, setPanelPeekWorkspaceId] = useState<string | undefined>(undefined);
  const [fullReview, setFullReview] = useState<FullWindowReview | null>(null);
  const rowWidth = layoutRowWidth ?? window.innerWidth;
  const layoutInput = {
    containerWidth: layoutRowWidth,
    sidebarWidth: layout.sidebarWidth,
    panelWidth: layout.panelWidth,
    sidebarCollapsed: layout.sidebarCollapsed,
    panelCollapsed,
    sidebarPeek,
    panelPeek: !!activeId && panelPeekWorkspaceId === activeId,
  };
  const layoutOutsideReview = resolveResponsiveLayout(layoutInput);
  const reviewLayout = fullReview && fullReview.workspaceId === activeId
    ? resolveFullWindowReview({ ...layoutInput, containerWidth: rowWidth }, layoutOutsideReview, fullReview.hidesPanel)
    : null;
  const responsive = reviewLayout ?? layoutOutsideReview;
  const sidebarCollapsed = responsive.sidebarCollapsed;
  const panelHidden = responsive.panelMode === "hidden";
  const panelFits = responsive.panelFits;
  // A review in a peeked panel goes on when the window grows, so the panel has to stay.
  const reviewOutgrowsPeek = reviewLayout !== null && panelFits && layoutInput.panelPeek;
  useEffect(() => {
    if (reviewOutgrowsPeek) setPanelCollapsed(false);
  }, [reviewOutgrowsPeek, setPanelCollapsed]);
  // Peeks are a temporary responsive override, so they end as soon as the
  // layout no longer needs them (or the workspace changes) rather than lingering.
  useEffect(() => {
    if (!responsive.narrow) setSidebarPeek(false);
  }, [responsive.narrow]);
  useEffect(() => {
    if (panelFits) {
      setPanelPeekWorkspaceId(undefined);
      return;
    }
    const peek = (e: Event) => setPanelPeekWorkspaceId((e as CustomEvent<PanelRevealDetail>).detail.workspaceId);
    window.addEventListener(PANEL_REVEAL_EVENT, peek);
    return () => window.removeEventListener(PANEL_REVEAL_EVENT, peek);
  }, [panelFits]);
  // Keeps a peek requested for the workspace being switched to: a reveal can
  // come just before its workspace opens.
  useEffect(() => setPanelPeekWorkspaceId((id) => (id === activeId ? id : undefined)), [activeId]);
  const [fullscreenSessionId, setFullscreenSessionId] = useState<string | undefined>(undefined);
  const mainView = layout.mainView;
  useEffect(() => {
    if (mainView.kind !== "attention") return;
    // From `current`, not this render's index: the queue may have just selected another row.
    setAttentionSelection((current) =>
      selectAttentionAt(attentionItems, selectedAttentionIndex(attentionItems, current), current),
    );
  }, [attentionItems, mainView.kind]);

  useEffect(() => {
    if (mainView.kind !== "attention") return;
    setAttentionClock(Date.now());
    const id = window.setInterval(() => setAttentionClock(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [mainView.kind]);
  // In-memory, bounded back stack: lets Project/Usage's Back walk the screen
  // history instead of falling straight through to the workspace.
  const viewHistoryRef = useRef<MainView[]>([]);
  const VIEW_HISTORY_LIMIT = 20;
  const setMainView = useCallback(
    (updater: MainView | ((prev: MainView) => MainView)) => {
      const current = useSettings.getState().layout.mainView;
      const next = typeof updater === "function" ? updater(current) : updater;
      if (!isSameMainView(current, next)) {
        viewHistoryRef.current = [...viewHistoryRef.current, current].slice(-VIEW_HISTORY_LIMIT);
      }
      void updateLayout({ mainView: next });
    },
    [updateLayout],
  );
  const goBack = useCallback((): MainView => {
    const target = viewHistoryRef.current.pop() ?? { kind: "workspace" };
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
  const closeMainView = useCallback(() => {
    viewHistoryRef.current = [];
    setMainView((v) => (v.kind === "workspace" ? v : { kind: "workspace" }));
  }, [setMainView]);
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
  const setUpCheck = useCallback((projectId: string) => {
    setMainView({ kind: "project", projectId, tab: "settings" });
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
  const showAttentionQueue = useCallback((selection: AttentionSelection | null) => {
    // A snooze can have run out since the last tick.
    setAttentionClock(Date.now());
    setAttentionSelection(selection);
    setMainView({ kind: "attention" });
  }, [setMainView]);
  const openAttentionQueue = useCallback(() => showAttentionQueue(null), [showAttentionQueue]);
  const openAttentionQueueAt = useCallback(
    (workspaceId: string, sessionId: string) => {
      // Home also lists snoozed sessions, which the queue would leave out.
      clearAttentionSnooze(workspaceId, sessionId);
      showAttentionQueue({ workspaceId, sessionId, index: 0 });
    },
    [clearAttentionSnooze, showAttentionQueue],
  );
  const [addingMachine, setAddingMachine] = useState(false);
  const openMachines = useCallback(() => {
    setAddingMachine(false);
    setMainView({ kind: "machines" });
  }, [setMainView]);
  const addMachine = useCallback(() => {
    setAddingMachine(true);
    setMainView({ kind: "machines" });
  }, [setMainView]);
  const openCompare = useCallback(() => {
    const left = activeWorkspace ?? workspaces[0];
    // The compare copy promises a same-project pair, so pick the right side
    // from the same project rather than whatever happens to be next.
    const right = workspaces.find((w) => w.id !== left?.id && w.projectId === left?.projectId);
    if (!left || !right) {
      toast.error("Need two workspaces in the same project to compare");
      return;
    }
    setMainView({ kind: "compare", leftWorkspaceId: left.id, rightWorkspaceId: right.id });
  }, [activeWorkspace, workspaces, setMainView]);
  const openFinish = useCallback((folder: string) => {
    if (activeWorkspace) setMainView({ kind: "finish", workspaceId: activeWorkspace.id, folder, remoteHost: activeWorkspace.remoteHost });
  }, [activeWorkspace, setMainView]);
  const leaveToPreviousView = useCallback(() => {
    if (goBack().kind === "workspace") focusPaneOnceUncovered(activeSessionId);
  }, [goBack, activeSessionId]);
  // Only when there's a workspace behind it — with none, the Dashboard is
  // also the workspace view's own fallback, so there's nothing to leave to.
  const closeDashboard = useCallback(() => {
    if (!activeId) return;
    closeMainView();
    focusPaneOnceUncovered(activeSessionId);
  }, [activeId, activeSessionId, closeMainView]);
  const openAttentionItem = useCallback((item: Pick<AttentionQueueItem, "workspaceId" | "sessionId">) => {
    setMainView({ kind: "workspace" });
    jumpAndFocusSession(item.workspaceId, item.sessionId);
  }, [setMainView]);
  const reviewAttentionItem = useCallback((item: Pick<AttentionQueueItem, "workspaceId" | "sessionId">, root?: string) => {
    openAttentionItem(item);
    revealWorkspacePanelTab(item.workspaceId, "diff", root);
  }, [openAttentionItem]);
  const openFinishedSession = useCallback((session: FinishedSession) => {
    const sessionId = takeFinishedSession(session);
    if (sessionId) openAttentionItem({ workspaceId: session.workspaceId, sessionId });
  }, [openAttentionItem]);
  const reviewFinishedSession = useCallback((session: FinishedSession, root?: string) => {
    const sessionId = takeFinishedSession(session);
    if (sessionId) reviewAttentionItem({ workspaceId: session.workspaceId, sessionId }, root);
  }, [reviewAttentionItem]);
  const handoffAttentionItem = useCallback((item: AttentionQueueItem) => {
    handleOpenWorkspace(item.workspaceId);
    addSession(item.workspaceId, undefined, buildAttentionHandoffPrompt(item));
    toast("Handed off to a new pane", { description: `${item.sessionName} · the brief is preloaded.` });
  }, [addSession, handleOpenWorkspace]);
  const answerAttentionItem = useCallback(async (item: AttentionQueueItem, answer: AttentionAnswer) => {
    const index = attentionItems.findIndex((i) => i.workspaceId === item.workspaceId && i.sessionId === item.sessionId);
    const next = attentionItems[index + 1] ?? attentionItems[index - 1];
    const outcome = item.promptId
      ? await answerPrompt(item.sessionId, item.promptId, answer.keystroke)
      : "unavailable";
    if (outcome !== "sent") {
      toastAnswerRefused(outcome);
      return false;
    }
    toast("Sent to the pane", { description: `${item.sessionName} · ${answer.label}` });
    // Only if it is still selected: the queue may have moved on by itself already.
    setAttentionSelection((current) =>
      next && current?.workspaceId === item.workspaceId && current.sessionId === item.sessionId
        ? { workspaceId: next.workspaceId, sessionId: next.sessionId, index }
        : current,
    );
    return true;
  }, [attentionItems]);
  const snoozeAttentionItem = useCallback(
    (item: AttentionQueueItem, minutes = DEFAULT_ATTENTION_SNOOZE_MINUTES) => {
      snoozeAttention(item.workspaceId, item.sessionId, minutes, {
        capturedAt: attentionCapturedAt(item.workspaceId, item.sessionId),
      });
      toast(`Snoozed for ${minutes} minutes`, {
        description: `${item.sessionName} will return to the queue.`,
        action: {
          label: "Undo",
          onClick: () => clearAttentionSnooze(item.workspaceId, item.sessionId),
        },
      });
    },
    [snoozeAttention, attentionCapturedAt, clearAttentionSnooze],
  );
  const returnAttentionItem = useCallback(
    (item: AttentionQueueItem) => {
      clearAttentionSnooze(item.workspaceId, item.sessionId);
      toast("Returned to the queue", { description: item.sessionName });
    },
    [clearAttentionSnooze],
  );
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
  // The pane an opened workspace focuses must not stay hidden behind another one
  // in fullscreen. In a layout effect, so that it is on screen before it gets the focus.
  useLayoutEffect(() => {
    if (!openRequest) return;
    const { activeId: opened, layouts: current } = useWorkspaces.getState();
    const openedLayout = opened ? current[opened] : undefined;
    setFullscreenSessionId((cur) =>
      cur && cur !== openedLayout?.activeSessionId && findLeaf(openedLayout?.root ?? null, cur) ? undefined : cur,
    );
  }, [openRequest]);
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
  const panesCovered = reviewLayout !== null;
  useEffect(() => {
    if (panesCovered) setResizeMode(false);
  }, [panesCovered, setResizeMode]);
  // A page covers the panes as a review does: both leave them inert until the next render.
  useEffect(() => setPanesCovered(panesCovered || !isWorkspaceView), [panesCovered, isWorkspaceView]);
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

  const launchAgentSession = useCallback(
    async (wsId: string, opts?: LaunchOptions, agentId?: AgentId) => {
      addSession(wsId, opts, undefined, agentId);
    },
    [addSession],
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
    setFullReview(null);
    if (panelFits) setPanelCollapsed((c) => !c);
    else setPanelPeekWorkspaceId(panelHidden ? activeId : undefined);
  }, [panelFits, panelHidden, setPanelCollapsed, activeId]);
  const panelOverlayOpen = isWorkbenchSpace && isWorkspaceView && responsive.panelMode === "overlay";
  const panelOverlayRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (panelOverlayOpen) panelOverlayRef.current?.focus();
  }, [panelOverlayOpen]);
  const closePanelOverlay = useCallback(() => setPanelPeekWorkspaceId(undefined), []);
  const handlePanelOverlayKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      closePanelOverlay();
      focusActiveTerminalIfWorkspace(true);
    },
    [closePanelOverlay, focusActiveTerminalIfWorkspace],
  );
  const openPanelTab = useCallback(
    (tab: "diff" | "files") => {
      if (!activeId) return;
      const shownTab = useSettings.getState().layout.panelActiveTabByWorkspace[activeId] ?? "files";
      if (!panelHidden && shownTab === tab) {
        togglePanel();
        focusPaneOnceUncovered(activeSessionId);
        return;
      }
      revealWorkspacePanelTab(activeId, tab);
    },
    [activeId, activeSessionId, panelHidden, togglePanel],
  );

  const handleShortcut = useGlobalShortcuts({
    activeId,
    isWorkbenchSpace,
    canLaunchHere: isWorkspaceView,
    panesCovered,
    sidebarRail: sidebarCollapsed,
    addSession: launchAgentSession,
    addTerminalSession,
    goToDashboard,
    openAttentionQueue,
    openSettings,
    openWorkspace: handleOpenWorkspace,
    splitPane,
    focusAdjacentPane,
    closeSession: closePane,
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

  // Focus the active terminal once, the first time a workspace session is
  // ready — and only when nothing else already has focus. Launch/refocus must
  // not steal focus afterwards: the terminal is a role="application" keyboard
  // trap, so a user reaching the sidebar or palette has to get there first.
  // F6 moves focus out of (and back into) the terminal.
  const didInitialTerminalFocus = useRef(false);
  useEffect(() => {
    if (didInitialTerminalFocus.current) return;
    if (!activeId || !activeSessionId || !isWorkspaceView) return;
    didInitialTerminalFocus.current = true;
    if (document.activeElement && document.activeElement !== document.body) return;
    focusActivePane(activeSessionId);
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
      void win.setTitle("Home — Atelier");
      return;
    }
    if (mainView.kind === "usage") {
      void win.setTitle("Usage — Atelier");
      return;
    }
    if (mainView.kind === "machines") {
      void win.setTitle("Machines — Atelier");
      return;
    }
    if (mainView.kind === "compare") {
      void win.setTitle("Compare workspaces — Atelier");
      return;
    }
    if (mainView.kind === "finish") {
      void win.setTitle("Finish a worktree — Atelier");
      return;
    }
    if (mainView.kind === "attention") {
      void win.setTitle("Attention Queue — Atelier");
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
        ? ` [${NEEDS_YOU}]`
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
      closePane(wsId, sessionId);
    });
  });

  // Narrowed once so the workspace-only toolbar bits below share a single
  // "are we in workspace view, with a workspace" check instead of repeating
  // `mainView.kind === "workspace" && activeWorkspace` at each call site.
  const toolbarWorkspace = mainView.kind === "workspace" ? activeWorkspace : undefined;

  const canReorganizeLayout = !!activeLayout && collectLeaves(activeLayout.root).length > 1;
  const newWorkspaceAction: ToolbarAction = {
    label: NEW_WORKSPACE_ACTION,
    tooltip: NEW_WORKSPACE_LABEL,
    icon: FolderPlus,
    onSelect: () => openNewWorkspace(),
  };
  const newTerminalAction: ToolbarAction | undefined = activeLayout && activeId
    ? {
        label: "New terminal",
        tooltip: withShortcut("New terminal", "new-terminal-session"),
        icon: SquareTerminal,
        onSelect: () => addTerminalSession(activeId),
      }
    : undefined;
  const newAgentAction: ToolbarAction | undefined = activeLayout && activeId
    ? {
        label: "New agent session",
        tooltip: withShortcut("New agent session", "new-agent-session"),
        icon: Plus,
        onSelect: () => void launchAgentSession(activeId),
      }
    : undefined;
  const sessionActions: ToolbarAction[] = newTerminalAction && newAgentAction ? [newTerminalAction, newAgentAction] : [];
  const layoutActions: ToolbarAction[] = activeLayout && activeId
    ? [
        {
          label: "Open browser pane",
          tooltip: "Open browser pane",
          icon: Globe,
          onSelect: () => {
            revealWorkspacePanelTab(activeId, "preview");
            openPreviewPane(activeId);
          },
        },
        ...(canReorganizeLayout
          ? [{ label: "Reorganize panes", tooltip: "Reorganize panes into a grid", icon: LayoutGrid, onSelect: () => reorganizeLayout(activeId) }]
          : []),
      ]
    : [];
  const renderToolbarAction = ({ label, tooltip, icon, onSelect }: ToolbarAction) => (
    <Tooltip key={label}>
      <TooltipTrigger asChild>
        <IconButton size="lg" icon={icon} label={label} onClick={onSelect} />
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );

  return (
    <TooltipProvider>
    <div className="flex h-screen flex-col bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[200] focus:rounded-md focus:border focus:border-border focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <header
        ref={headerRef}
        data-tauri-drag-region
        className={cn(
          "shrink-0 border-b border-border bg-card/60",
          compactHeader ? "flex flex-col" : "flex h-10 items-center gap-3",
        )}
      >
        <div className={cn("flex min-w-0 items-center gap-3", compactHeader ? "h-10 px-4" : "flex-1 pl-4")}>
          <div className="flex shrink-0 items-center gap-1.5">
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
                <button
                  type="button"
                  aria-label="Home"
                  aria-current={isDashboardView ? "true" : undefined}
                  onClick={goToDashboard}
                  className={cn(
                    "flex items-center gap-1.5 rounded-md px-1.5 py-1 transition-colors hover:bg-surface-1 focus-ring",
                    isDashboardView && "bg-primary/10",
                  )}
                >
                  <LayoutDashboard className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="font-mono text-xs font-semibold tracking-[0.25em] uppercase" style={{ color: "var(--primary)" }}>
                    ATELIER
                  </span>
                  {import.meta.env.DEV && (
                    <span
                      className="rounded-md px-1 font-mono text-xs font-semibold tracking-[0.15em] uppercase"
                      style={{ background: "var(--primary-glow)", color: "var(--foreground)" }}
                    >
                      DEV
                    </span>
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent>{withShortcut("Home", "dashboard")}</TooltipContent>
            </Tooltip>
          </div>

          <div data-tauri-drag-region="deep" className="flex min-w-0 flex-1 items-center justify-center gap-2 overflow-hidden">
            {breadcrumbSegments.length > 0 && (
              <Breadcrumb
                segments={breadcrumbSegments}
                collapseMiddle
                machine={toolbarWorkspace ? { label: toolbarWorkspace.remoteHost ?? "local", host: toolbarWorkspace.remoteHost } : undefined}
              />
            )}
          </div>

          {compactHeader && (
            <div className="shrink-0 border-l border-border/60 pl-1">
              <WindowControls />
            </div>
          )}
        </div>

        <div className={cn("flex min-w-0 items-center gap-1.5", compactHeader ? "h-9 overflow-x-auto border-t border-border/40 px-3" : "shrink-0 overflow-hidden")}>
          {toolbarWorkspace && (
          <div className="mr-1 flex shrink-0 items-center gap-1.5 border-r border-border/60 pr-2" data-testid="workspace-toolbar">
            {!narrow && !compactHeader && (
              <>
                {renderToolbarAction(newWorkspaceAction)}
                {newTerminalAction && renderToolbarAction(newTerminalAction)}
                {activeId && activeLayout && (
                  <NewSessionSplitButton
                    size="lg"
                    defaultAgentId={toolbarWorkspace.agentId}
                    onNewSession={(agentId) => void launchAgentSession(activeId, undefined, agentId)}
                  />
                )}
                {activeId && activeLayout && (
                  <LaunchPopover
                    agentId={toolbarWorkspace.agentId}
                    remoteHost={toolbarWorkspace.remoteHost}
                    defaults={resolveInheritedLaunchDefaults(
                      globalLaunchDefaults,
                      activeWorkspaceProject?.launchDefaults,
                      toolbarWorkspace.launchDefaults,
                    )}
                    onLaunch={(opts) => void launchAgentSession(activeId, opts)}
                    onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                  />
                )}
                {layoutActions.map(renderToolbarAction)}
              </>
            )}
            {activeId && gitSummary && gitSummary.files > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() => openPanelTab("diff")}
                    className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 font-mono text-xs text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
                  >
                    <GitCompare className="size-3.5" aria-hidden="true" />
                    <span>{gitSummary.files} change{gitSummary.files === 1 ? "" : "s"}</span>
                    <span className="text-pulse">{formatAdded(gitSummary)}</span>
                    <span className="text-destructive">−{gitSummary.removed}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent>{withShortcut("Review changes", "panel-diff")}</TooltipContent>
              </Tooltip>
            )}
            <WorkspaceSettingsButton
              workspace={toolbarWorkspace}
              icon={MoreHorizontal}
              label="Workspace actions"
              tooltip="Workspace actions"
              extraActions={narrow || compactHeader ? [newWorkspaceAction, ...sessionActions, ...layoutActions] : undefined}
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
          {blockedSessionCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={openAttentionQueue}
                  className={cn(ATTENTION_BUTTON_CLASSES, "shrink-0 rounded-full px-2 py-0.5")}
                >
                  {blockedPosition
                    ? `${NEEDS_YOU} · ${blockedPosition.index}/${blockedPosition.total}`
                    : blockedSessionLabel(blockedSessionCount)}
                </button>
              </TooltipTrigger>
              <TooltipContent>{withShortcut("Open the Attention Queue", "attention-queue")}</TooltipContent>
            </Tooltip>
          )}
          <UpdateNotice onInstall={() => void requestUpdateInstall()} />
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
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="lg" icon={MoreHorizontal} label="More" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={openUsage}>
                <Activity className="size-3.5" aria-hidden="true" />
                Usage
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={openMachines}>
                <Server className="size-3.5" aria-hidden="true" />
                Machines
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={openCompare}>
                <GitCompare className="size-3.5" aria-hidden="true" />
                Compare workspaces
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => openNewWorkspace()}>
                <FolderPlus className="size-3.5" aria-hidden="true" />
                {NEW_WORKSPACE_LABEL}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setShortcutsOpen(true)}>
                <CircleHelp className="size-3.5" aria-hidden="true" />
                Keyboard shortcuts
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {!compactHeader && (
          <div className="mr-4 shrink-0 border-l border-border/60 pl-1">
            <WindowControls />
          </div>
        )}
      </header>

      <div ref={layoutRowRef} className="flex flex-1 overflow-hidden">
        <Sidebar
          onNewWorkspace={() => openNewWorkspace()}
          onOpenWorkspace={handleOpenWorkspace}
          width={effectiveSidebarWidth}
          collapsed={sidebarCollapsed}
          onOpenProject={openProject}
          onOpenSession={(workspaceId, sessionId) => {
            setMainView({ kind: "workspace" });
            jumpToSession(workspaceId, sessionId);
          }}
          isWorkspaceView={isWorkspaceView}
          activeProjectId={mainView.kind === "project" ? mainView.projectId : undefined}
        />
        {!sidebarCollapsed && (
          <ResizeHandle
            label="Resize sidebar"
            onResize={handleSidebarResize}
            value={effectiveSidebarWidth}
            min={SIDEBAR_WIDTH_MIN}
            max={SIDEBAR_WIDTH_MAX}
          />
        )}

        <main id="main-content" tabIndex={-1} className="flex min-w-0 flex-1 flex-col overflow-hidden outline-none">
        <div className="relative flex flex-1 overflow-hidden">
        {/* isolate: a fullscreen pane is above its neighbours, not above a review or the panel. */}
        <section
          inert={panesCovered}
          className={cn("relative isolate flex min-w-0 flex-col overflow-hidden", panesCovered ? "flex-none" : "flex-1")}
          style={{ width: reviewLayout?.paneAreaWidth }}
        >
          {/* terminal area */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div
            className="relative flex min-h-0 flex-1 overflow-hidden bg-background"
            onPointerDown={panelOverlayOpen ? closePanelOverlay : undefined}
          >
            {!loaded ? (
              loadError ? (
                <BootRecovery error={loadError} onRetry={() => void loadWorkspaces()} />
              ) : (
                <LoadingState className="h-full w-full justify-center" />
              )
            ) : (
              <>
                {mainView.kind === "settings" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <SettingsScreen
                      onClose={() => { closeMainView(); focusPaneOnceUncovered(activeSessionId); }}
                      activeTab={mainView.tab}
                      onTabChange={goToSettingsTab}
                    />
                  </div>
                )}

                {mainView.kind === "project" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <ProjectScreen
                      key={mainView.projectId}
                      projectId={mainView.projectId}
                      initialTab={mainView.tab}
                      onClose={leaveToPreviousView}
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
                      onAddSshHost={addMachine}
                      onNewWorkspace={() => openNewWorkspace()}
                      onOpenMachines={openMachines}
                      onOpenAttentionQueue={openAttentionQueue}
                      onAnswerSession={openAttentionQueueAt}
                      onOpenFinished={openFinishedSession}
                      onReviewFinished={reviewFinishedSession}
                      onSetUpCheck={setUpCheck}
                      onFocusSidebar={focusSidebar}
                      onCompare={(leftWorkspaceId, rightWorkspaceId, base) => setMainView({ kind: "compare", leftWorkspaceId, rightWorkspaceId, base })}
                    />
                  </div>
                )}

                {mainView.kind === "usage" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <UsageView onClose={leaveToPreviousView} onOpenWorkspace={handleOpenWorkspace} />
                  </div>
                )}

                {mainView.kind === "compare" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <WorkspaceCompare
                      leftWorkspaceId={mainView.leftWorkspaceId}
                      rightWorkspaceId={mainView.rightWorkspaceId}
                      base={mainView.base}
                      onClose={leaveToPreviousView}
                      onPickLeft={(id) => setMainView((v) => (v.kind === "compare" ? { ...v, leftWorkspaceId: id, base: undefined } : v))}
                      onPickRight={(id) => setMainView((v) => (v.kind === "compare" ? { ...v, rightWorkspaceId: id, base: undefined } : v))}
                    />
                  </div>
                )}

                {mainView.kind === "finish" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <FinishWorktreeView
                      key={`${mainView.remoteHost ?? ""}:${mainView.folder}`}
                      folder={mainView.folder}
                      remoteHost={mainView.remoteHost}
                      onClose={leaveToPreviousView}
                      onOpenReview={() => {
                        handleOpenWorkspace(mainView.workspaceId);
                        revealWorkspacePanelTab(mainView.workspaceId, "diff", mainView.folder);
                      }}
                      onFinished={closeMainView}
                    />
                  </div>
                )}

                {mainView.kind === "machines" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <MachinesScreen
                      onClose={leaveToPreviousView}
                      onOpenWorkspace={handleOpenWorkspace}
                      startAdding={addingMachine}
                      onNewWorkspace={(host) => openNewWorkspace({ host })}
                    />
                  </div>
                )}

                {mainView.kind === "attention" && (
                  <div className={MAIN_VIEW_OVERLAY_CLASSNAME}>
                    <AttentionQueue
                      items={attentionItems}
                      selectedIndex={attentionIndex}
                      onSelect={selectAttentionItem}
                      onOpen={openAttentionItem}
                      onReview={reviewAttentionItem}
                      onAnswer={answerAttentionItem}
                      onHandoff={handoffAttentionItem}
                      onSnooze={snoozeAttentionItem}
                      onReturn={returnAttentionItem}
                      snoozed={snoozedAttentionItems}
                      now={attentionClock}
                      onClose={() => {
                        closeMainView();
                        focusPaneOnceUncovered(activeSessionId);
                      }}
                      onFlag={(item) => flagSession(item.workspaceId, item.sessionId, !item.flagged)}
                      onMute={(item) => muteSession(item.workspaceId, item.sessionId, !item.muted)}
                      stats={{
                        blocked: attentionItems.length,
                        machines: new Set(attentionItems.map((item) => item.host ?? "local")).size,
                        snoozed: snoozedAttentionCount,
                      }}
                    />
                  </div>
                )}

                {resizeMode && activeLayout && isWorkspaceView && (
                  <div
                    className="pointer-events-none absolute left-3 top-3 z-[100] flex items-center gap-1.5 rounded-md bg-card/95 px-2 py-1 font-mono text-xs tracking-widest shadow-[var(--elevation-2)] backdrop-blur-sm"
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
                  {/* Only the most recent workspaces stay mounted, so terminals don't
                      pile up in memory. The others keep their PTY and replay on
                      return. Sorted, because moving a pane tree in the DOM would
                      reset its scroll positions. */}
                  {[...recentWorkspaceIds].sort().map((wsId) => {
                    const layout = layouts[wsId];
                    const ws = workspaces.find((w) => w.id === wsId);
                    if (!ws || !layout) return null;
                    return (
                      <WorkspacePaneLayer
                        key={wsId}
                        wsId={wsId}
                        ws={ws}
                        layout={layout}
                        isActiveWs={wsId === activeId}
                        covered={panesCovered || !isWorkspaceView}
                        fullscreenSessionId={fullscreenSessionId}
                        setFullscreenSessionId={setFullscreenSessionId}
                        sensors={sensors}
                        handleDragEnd={handleDragEnd}
                        launchAgentSession={launchAgentSession}
                        handleShortcut={handleShortcut}
                      />
                    );
                  })}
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
              workspaceName={activeWorkspace?.name}
              changes={gitSummary}
              onOpenChanges={activeId ? () => openPanelTab("diff") : undefined}
              cwd={focusedSession?.liveCwd}
              usageWarning={usageWarning}
              onOpenUsage={openUsage}
              version={currentVersion}
              onOpenChangelog={() => openSettings("about")}
            />

          </div>
        </section>

        {isWorkbenchSpace && !panelHidden && isWorkspaceView && (
          <>
            {!panelOverlayOpen && !panesCovered && (
              <ResizeHandle
                label="Resize workspace panel"
                onResize={handlePanelResize}
                value={panelWidth}
                min={PANEL_WIDTH_MIN}
                max={getPanelWidthMax()}
              />
            )}
            {/* One element for both modes: a new one would close a review that a resize docks. */}
            <div
              ref={panelOverlayRef}
              {...(panelOverlayOpen && {
                role: panesCovered ? undefined : "dialog",
                "aria-label": panesCovered ? undefined : "Workspace panel",
                tabIndex: -1,
                onKeyDown: handlePanelOverlayKeyDown,
                "data-testid": "panel-overlay",
              })}
              className={
                panelOverlayOpen
                  ? cn(
                      "absolute inset-y-0 right-0 z-30 flex max-w-full overflow-hidden border-l border-border bg-card shadow-[var(--elevation-2)]",
                      panesCovered && "left-0",
                    )
                  : "contents"
              }
            >
              <ErrorBoundary label="Panel error">
                <WorkspacePanel
                  workspaceId={activeWorkspace.id}
                  folder={activeWorkspace.folder}
                  folders={activeWorkspace.folders}
                  remoteHost={activeWorkspace.remoteHost}
                  width={panelWidth}
                  fullWindowReview={rowWidth < REVIEW_FULL_WINDOW_BELOW}
                  overlay={panelOverlayOpen}
                  onFullWindowReviewChange={setFullReview}
                  onHide={togglePanel}
                  onFinishWorktree={openFinish}
                  onSetUpCheck={setUpCheck}
                />
              </ErrorBoundary>
            </div>
          </>
        )}
        </div>
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        initialQuery={paletteInitialQuery}
        onClose={() => { setPaletteOpen(false); focusActiveTerminalIfWorkspace(isWorkspaceView); }}
        onSelectWorkspace={(id) => { handleOpenWorkspace(id); setPaletteOpen(false); }}
        onOpenDashboard={() => { goToDashboard(); setPaletteOpen(false); }}
        onOpenAttentionQueue={() => { openAttentionQueue(); setPaletteOpen(false); }}
        onOpenMachines={() => { openMachines(); setPaletteOpen(false); }}
        onOpenCompare={() => { openCompare(); setPaletteOpen(false); }}
        onFinishWorktree={() => {
          if (activeWorkspace) openFinish(activeWorkspaceRoot(activeWorkspace, layout.panelActiveRootByWorkspace));
          setPaletteOpen(false);
        }}
        onOpenUsage={() => { openUsage(); setPaletteOpen(false); }}
        onOpenSettings={(tab) => { openSettings(tab); setPaletteOpen(false); }}
        onOpenProject={(id) => { openProject(id); setPaletteOpen(false); }}
        onShowShortcuts={() => { setShortcutsOpen(true); setPaletteOpen(false); }}
        onNewWorkspace={() => openNewWorkspace()}
        sessionActionsEnabled={isWorkbenchSpace && !!activeId}
        hasFocusedSession={!!activeSessionId}
        focusedPaneId={isWorkspaceView ? activeSessionId : undefined}
        activeWorkspace={activeWorkspace}
        onNewTerminalSession={withActiveWorkspace(addTerminalSession)}
        onNewAgentSession={(agentId) => { if (activeId) void launchAgentSession(activeId, undefined, agentId); }}
        onSplitHorizontal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "horizontal", "agent"))}
        onSplitVertical={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "vertical", "agent"))}
        onSplitHorizontalTerminal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "horizontal", "terminal"))}
        onSplitVerticalTerminal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "vertical", "terminal"))}
        onCloseFocusedPane={closeFocusedPaneFromPalette}
        onReorganizeLayout={withActiveWorkspace(reorganizeLayout)}
        canReorganizeLayout={canReorganizeLayout}
        blockedSessionCount={blockedSessionCount}
        onGoToNextBlocked={focusNextBlockedSession}
        showPreview
      />
      <NewWorkspaceDialog
        open={newWorkspaceOpen}
        onOpenChange={setNewWorkspaceOpen}
        onLaunch={launchNewWorkspace}
        projectId={newWorkspaceContext.projectId}
        defaultHost={newWorkspaceContext.host}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => { setShortcutsOpen(false); focusActiveTerminalIfWorkspace(isWorkspaceView); }} />
      <WhatsNewDialog
        open={whatsNew.open}
        entries={whatsNew.entries}
        onClose={whatsNew.close}
        onOpenChangelog={() => { whatsNew.close(); openSettings("about"); }}
      />
      {quitConfirmDialogJsx}
      {updateConfirmDialogJsx}
      {closePaneConfirmDialogJsx}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        <span key={announcementId}>{announcement}</span>
      </div>
      <Toaster position="bottom-right" />
    </div>
    </TooltipProvider>
  );
}

export default App;
