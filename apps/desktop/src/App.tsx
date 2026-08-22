import { useEffect, useCallback, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Plus, SquareTerminal, PanelRightClose, PanelRightOpen, PanelLeftClose, PanelLeftOpen, LayoutDashboard, CircleHelp, Globe, Settings, Tag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/atoms/IconButton";
import { Toaster } from "@/components/ui/sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { ImportWorkspaceButton } from "@/components/atoms/ImportWorkspaceButton";
import { WorkspacePanel } from "@/components/WorkspacePanel";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { useThemeVars } from "@/lib/useThemeVars";
import { collectLeaves } from "@/lib/paneTree";
import { WorkspacePaneLayer } from "@/components/organisms/WorkspacePaneLayer";
import { computeDropZone } from "@/lib/dropZone";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { Dashboard } from "@/components/organisms/Dashboard";
import { SettingsScreen } from "@/components/organisms/SettingsScreen";
import { ProjectScreen } from "@/components/organisms/ProjectScreen";
import { CommandPalette } from "@/components/organisms/CommandPalette";
import { ShortcutsModal } from "@/components/organisms/ShortcutsModal";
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
import { useAppBootstrap } from "@/lib/useAppBootstrap";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import { CHANGELOG_ENTRIES } from "@/lib/changelog";
import { sessionLabel } from "@/lib/sessionLabel";
import { computeBreadcrumbSegments, type MainView } from "@/lib/breadcrumbSegments";
import { SETTINGS_TABS } from "@/lib/settingsTabs";
import { StatusBar } from "@/components/atoms/StatusBar";
import { useWorkspaces, useActiveWorkspace, useActiveLayout, useBlockedSessionCount, collectBlockedQueue } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { hostKeyFor, hasLiveAgentSessionsOnHost, confirmAccountSwitchIfNeeded } from "@/lib/accountSwitchWarning";
import { openFolderAsWorkspace } from "@/lib/openFolderWorkspace";
import type { LaunchOptions } from "@/lib/agents";
import { WindowControls } from "@/components/molecules/WindowControls";

// Hoisted so useSensor's internal useMemo (keyed on [sensor, options]) sees a
// stable `options` reference across renders — an inline object literal here
// would be a new reference every render, making `sensors` (passed down to
// every WorkspacePaneLayer) change identity every render too and defeating
// that component's React.memo.
const SENSOR_OPTIONS = { activationConstraint: { distance: 5 } };

function App() {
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
  const dropSession = useWorkspaces((s) => s.dropSession);
  const openWorkspace = useWorkspaces((s) => s.open);
  const deactivate = useWorkspaces((s) => s.deactivate);
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const runScript = useWorkspaces((s) => s.runScript);
  const addLogSession = useWorkspaces((s) => s.addLogSession);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const revealPanel = useWorkspaces((s) => s.revealPanel);
  const panelRevealRequest = useWorkspaces((s) => (activeId ? s.panelRevealRequest[activeId] ?? 0 : 0));
  const stepResize = useWorkspaces((s) => s.stepResize);
  const focusAdjacentPane = useWorkspaces((s) => s.focusAdjacentPane);
  const focusNextBlockedSession = useWorkspaces((s) => s.focusNextBlockedSession);
  const focusPreviousBlockedSession = useWorkspaces((s) => s.focusPreviousBlockedSession);
  const createWorkspace = useWorkspaces((s) => s.create);
  const defaultAgentId = useSettings((s) => s.defaultAgentId);
  const blockedSessionCount = useBlockedSessionCount();
  const currentVersion = CHANGELOG_ENTRIES[0]?.version;

  const activeWorkspace = useActiveWorkspace();
  const activeLayout = useActiveLayout();
  const activeSessionId = activeLayout?.activeSessionId;
  const isWorkbenchSpace = !!activeWorkspace;

  // Position of the active session within the global blocked-session queue —
  // undefined unless the focused session is itself one of the blocked ones,
  // so the toolbar indicator only shows while parked in the queue.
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
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(true);
  // Keyed by workspace id, not just the counter value — switching activeId to
  // a workspace whose panelRevealRequest happens to differ from the previous
  // workspace's must not itself read as a reveal request.
  const panelRevealRequestRef = useRef({ workspaceId: activeId, value: panelRevealRequest });
  useEffect(() => {
    const prev = panelRevealRequestRef.current;
    if (prev.workspaceId === activeId && panelRevealRequest !== prev.value) {
      setPanelCollapsed(false);
    }
    panelRevealRequestRef.current = { workspaceId: activeId, value: panelRevealRequest };
  }, [activeId, panelRevealRequest]);
  const [fullscreenSessionId, setFullscreenSessionId] = useState<string | undefined>(undefined);
  const [mainView, setMainView] = useState<MainView>({ kind: "workspace" });
  const viewingProject = useProjects((s) =>
    mainView.kind === "project" ? s.projects.find((p) => p.id === mainView.projectId) : undefined,
  );
  const activeWorkspaceProject = useProjects((s) =>
    activeWorkspace ? s.projects.find((p) => p.id === activeWorkspace.projectId) : undefined,
  );

  const closeMainView = useCallback(() => setMainView({ kind: "workspace" }), []);
  const openSettings = useCallback((tab?: string) => {
    setMainView({ kind: "settings", tab: tab ?? "general" });
  }, []);
  const openProject = useCallback((projectId: string) => {
    setMainView({ kind: "project", projectId });
  }, []);
  const handleOpenWorkspace = useCallback(
    (id: string) => {
      setMainView({ kind: "workspace" });
      openWorkspace(id);
    },
    [openWorkspace],
  );
  const goToDashboard = useCallback(() => {
    closeMainView();
    deactivate();
  }, [closeMainView, deactivate]);
  // First-run empty state: skip the dashboard's project form and go straight
  // to picking a folder — the common case for a brand-new user is "I have a
  // folder, open it", not "let me name a project first".
  const handleOpenFolder = useCallback(async () => {
    try {
      const id = await openFolderAsWorkspace(defaultAgentId, createWorkspace);
      if (id) handleOpenWorkspace(id);
    } catch {
      toast.error("Could not open folder");
    }
  }, [defaultAgentId, createWorkspace, handleOpenWorkspace]);

  const resetSettingsTab = useCallback(() => {
    setMainView((v) => (v.kind === "settings" ? { ...v, tab: SETTINGS_TABS[0].id } : v));
  }, []);

  const breadcrumbSegments = useMemo(
    () =>
      computeBreadcrumbSegments({
        mainView,
        activeWorkspace,
        activeWorkspaceProject,
        viewingProject,
        activeLayout,
        actions: { openProject, closeMainView, resetSettingsTab },
      }),
    [mainView, viewingProject, activeWorkspaceProject, activeWorkspace, activeLayout, openProject, closeMainView, resetSettingsTab],
  );

  const [resizeMode, setResizeMode] = useResizeMode(
    activeId,
    activeSessionId,
    stepResize,
    activeSessionId ? () => window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)) : undefined,
  );
  const [sidebarWidth, setSidebarWidth] = useState(320);
  const [panelWidth, setPanelWidth] = useState(320);
  const COLLAPSED_SIDEBAR_WIDTH = 48;
  const effectiveSidebarWidth = sidebarCollapsed ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth;

  const handleSidebarResize = useCallback((delta: number) => {
    setSidebarWidth((w) => Math.max(140, Math.min(400, w + delta)));
  }, []);

  const handlePanelResize = useCallback((delta: number) => {
    setPanelWidth((w) => Math.max(220, Math.min(Math.floor(window.innerWidth / 2), w - delta)));
  }, []);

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

  const handleShortcut = useGlobalShortcuts({
    activeId,
    isWorkbenchSpace,
    canLaunchHere: mainView.kind === "workspace",
    addSession: launchAgentSession,
    addTerminalSession,
    deactivate,
    splitPane,
    focusAdjacentPane,
    closeSession,
    requestClosePane,
    focusNextBlockedSession,
    focusPreviousBlockedSession,
    setShortcutsOpen,
    setPaletteOpen,
    setResizeMode,
    setFullscreenSessionId,
  });

  // Restore terminal focus whenever the active workspace or active session changes.
  // Workspaces switch via CSS visibility (not unmount), so xterm loses focus silently.
  // Also re-focus when the native window regains focus (alt-tab, OS-level switch).
  // window.addEventListener("focus") is unreliable in WebView2 — use the Tauri API instead.
  useEffect(() => {
    if (!activeId || !activeSessionId) return;

    const focusActiveTerminal = () => {
      window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`));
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
  }, [activeId, activeSessionId]);

  // Keep the native window title in sync with whatever's currently shown —
  // the active session by default, or the Settings/Project page when one of
  // those is the current mainView.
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

  const sensors = useSensors(useSensor(PointerSensor, SENSOR_OPTIONS));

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
                onClick={() => setSidebarCollapsed((c) => !c)}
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
                onClick={goToDashboard}
              />
            </TooltipTrigger>
            <TooltipContent>Dashboard (Ctrl+Shift+N)</TooltipContent>
          </Tooltip>
          <div className="flex items-center gap-1.5 border-l border-border/60 pl-1.5">
            <span
              className="font-mono text-micro font-semibold tracking-[0.25em] uppercase"
              style={{ color: "var(--primary-dim)" }}
            >
              ATELIER
            </span>
            {import.meta.env.DEV && (
              <span
                className="rounded px-1 font-mono text-micro font-semibold tracking-[0.15em] uppercase"
                style={{ background: "var(--primary-glow)", color: "var(--primary)" }}
              >
                DEV
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <ImportWorkspaceButton />
          <div className="ml-0.5 flex items-center gap-1.5 border-l border-border/60 pl-1.5">
            {blockedSessionCount > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={focusNextBlockedSession}
                    className="rounded-full bg-signal-amber-glow px-2 py-0.5 font-mono text-micro font-semibold text-signal-amber transition-colors hover:brightness-110"
                  >
                    {blockedSessionCount} need{blockedSessionCount === 1 ? "s" : ""} you
                  </button>
                </TooltipTrigger>
                <TooltipContent>Cycle to the next session that needs you</TooltipContent>
              </Tooltip>
            )}
            <NotificationCenter />
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton
                  size="lg"
                  icon={CircleHelp}
                  label="Keyboard shortcuts"
                  onClick={() => setShortcutsOpen(true)}
                />
              </TooltipTrigger>
              <TooltipContent>Keyboard shortcuts (?)</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <IconButton
                  size="lg"
                  icon={Settings}
                  label="Settings"
                  onClick={() => openSettings()}
                />
              </TooltipTrigger>
              <TooltipContent>Settings</TooltipContent>
            </Tooltip>
            {currentVersion && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openSettings("about")}
                    className="gap-1.5 px-2"
                  >
                    <Tag className="size-4" />
                    <span className="font-mono text-micro tracking-wider">v{currentVersion}</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Version {currentVersion} — What's new</TooltipContent>
              </Tooltip>
            )}
            <div className="ml-1 border-l border-border/60 pl-1">
              <WindowControls />
            </div>
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          onNewWorkspace={() => void handleOpenFolder()}
          onOpenWorkspace={handleOpenWorkspace}
          width={effectiveSidebarWidth}
          collapsed={sidebarCollapsed}
          onOpenProject={openProject}
        />
        {!sidebarCollapsed && <ResizeHandle onResize={handleSidebarResize} />}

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
              {blockedPosition && (
                <span className="rounded-full bg-signal-amber-glow px-2 py-0.5 font-mono text-micro font-semibold uppercase tracking-wider text-signal-amber">
                  NEEDS YOU - {blockedPosition.index} of {blockedPosition.total} - {toolbarWorkspace.name}
                </span>
              )}
              {activeLayout && (
                <>
                  <UsageWarningBadge indicator={usageWarning} />
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        size="lg"
                        icon={SquareTerminal}
                        label="New terminal session"
                        onClick={() => activeId && addTerminalSession(activeId)}
                      />
                    </TooltipTrigger>
                    <TooltipContent>New terminal session (Ctrl+Shift+S)</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        size="lg"
                        icon={Plus}
                        label="New session"
                        onClick={() => activeId && void launchAgentSession(activeId)}
                      />
                    </TooltipTrigger>
                    <TooltipContent>New session (Ctrl+Shift+T)</TooltipContent>
                  </Tooltip>
                  {activeId && (
                    <LaunchPopover
                      agentId={toolbarWorkspace.agentId}
                      defaults={toolbarWorkspace.launchDefaults ?? {}}
                      onLaunch={(opts) => void launchAgentSession(activeId, opts)}
                      onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                    />
                  )}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <IconButton
                        size="lg"
                        icon={Globe}
                        label="Open preview pane"
                        onClick={() => {
                          if (!activeId) return;
                          revealPanel(activeId);
                          openPreviewPane(activeId);
                        }}
                      />
                    </TooltipTrigger>
                    <TooltipContent>Open preview pane</TooltipContent>
                  </Tooltip>
                </>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <IconButton
                    size="lg"
                    icon={panelCollapsed ? PanelRightOpen : PanelRightClose}
                    label={panelCollapsed ? "Show panel" : "Hide panel"}
                    onClick={() => setPanelCollapsed((c) => !c)}
                  />
                </TooltipTrigger>
                <TooltipContent>{panelCollapsed ? "Show panel" : "Hide panel"}</TooltipContent>
              </Tooltip>
            </div>
            )}
          </div>
        )}

        <div className="flex flex-1 overflow-hidden">
        <section className="relative flex flex-1 flex-col overflow-hidden">
          {/* terminal area */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-background">
            {!loaded ? (
              <div className="flex h-full w-full items-center justify-center font-mono text-xs text-subtle-foreground tracking-widest">
                LOADING…
              </div>
            ) : mainView.kind === "settings" ? (
              <SettingsScreen
                onClose={() => { closeMainView(); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }}
                activeTab={mainView.tab}
                onTabChange={(tab) => setMainView((v) => (v.kind === "settings" ? { ...v, tab } : v))}
              />
            ) : mainView.kind === "project" ? (
              <ProjectScreen
                key={mainView.projectId}
                projectId={mainView.projectId}
                onClose={closeMainView}
                onOpenWorkspace={handleOpenWorkspace}
              />
            ) : (
              <>
                {/* Dashboard — shown when no workspace is active */}
                {!activeId && (
                  <Dashboard onOpenProject={openProject} />
                )}

                {/*
                 * Only the active workspace's pane tree is mounted — switching
                 * away fully unmounts SessionPane/Terminal (xterm, WebGL,
                 * ResizeObserver, dnd-kit, Tauri listeners) for every other
                 * workspace ever opened, rather than leaving them alive forever
                 * behind visibility:hidden. The underlying Rust PTY keeps
                 * running regardless (see usePtySession's attach-not-respawn
                 * logic); switching back remounts and reattaches to it, replaying
                 * scrollback into the fresh xterm instance.
                 */}
                {resizeMode && activeLayout && (
                  <div
                    className="pointer-events-none absolute left-3 top-3 z-[100] flex items-center gap-1.5 rounded border bg-card/95 px-2 py-1 font-mono text-micro tracking-widest shadow-[var(--elevation-2)] backdrop-blur-sm"
                    style={{
                      borderColor: "color-mix(in srgb, var(--primary) 45%, transparent)",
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
              </>
            )}
          </div>

            <StatusBar
              sessionCount={activeLayout ? collectLeaves(activeLayout.root).length : 0}
              activeModel={activeWorkspace?.launchDefaults?.model}
              blockedCount={blockedSessionCount}
            />

          </div>
        </section>

        {isWorkbenchSpace && !panelCollapsed && mainView.kind === "workspace" && (
          <>
            <ResizeHandle onResize={handlePanelResize} />
            <ErrorBoundary label="Panel error">
              <WorkspacePanel
                workspaceId={activeWorkspace.id}
                folder={activeWorkspace.folder}
                remoteHost={activeWorkspace.remoteHost}
                width={panelWidth}
                onRunScript={(spec) => { if (activeId) runScript(activeId, spec); }}
                onRunLog={(spec) => { if (activeId) addLogSession(activeId, spec); }}
              />
            </ErrorBoundary>
          </>
        )}
        </div>
        </div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => { setPaletteOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }}
        onSelectWorkspace={(id) => { handleOpenWorkspace(id); setPaletteOpen(false); }}
        onNewWorkspace={() => { goToDashboard(); setPaletteOpen(false); }}
        onOpenSettings={() => { openSettings(); setPaletteOpen(false); }}
        onShowShortcuts={() => { setShortcutsOpen(true); setPaletteOpen(false); }}
        sessionActionsEnabled={isWorkbenchSpace && !!activeId}
        hasFocusedSession={!!activeSessionId}
        onNewTerminalSession={withActiveWorkspace(addTerminalSession)}
        onNewAgentSession={withActiveWorkspace((id) => void launchAgentSession(id))}
        onSplitHorizontal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "horizontal", "agent"))}
        onSplitVertical={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "vertical", "agent"))}
        onCloseFocusedPane={closeFocusedPaneFromPalette}
        blockedSessionCount={blockedSessionCount}
        onGoToNextBlocked={focusNextBlockedSession}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => { setShortcutsOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }} />
      {quitConfirmDialogJsx}
      {closePaneConfirmDialogJsx}
      {accountSwitchConfirmDialogJsx}
      <Toaster position="bottom-right" />
    </main>
    </TooltipProvider>
  );
}

export default App;
