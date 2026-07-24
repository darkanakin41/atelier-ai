import { useEffect, useCallback, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { Plus, SquareTerminal, PanelRightClose, PanelRightOpen, CircleHelp, Radio, Globe } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { Sidebar } from "@/components/Sidebar";
import { WorkspacePanel } from "@/components/WorkspacePanel";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { useThemeVars } from "@/lib/useThemeVars";
import { collectLeaves } from "@/lib/paneTree";
import { WorkspacePaneLayer } from "@/components/organisms/WorkspacePaneLayer";
import { computeDropZone } from "@/lib/dropZone";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { NewWorkspacePage } from "@/components/NewWorkspacePage";
import { SettingsScreen } from "@/components/organisms/SettingsScreen";
import { CommandPalette } from "@/components/organisms/CommandPalette";
import { ShortcutsModal } from "@/components/organisms/ShortcutsModal";
import { NotificationCenter } from "@/components/organisms/NotificationCenter";
import { ActivityDigestPanel } from "@/components/organisms/ActivityDigestPanel";
import { useConfirm } from "@/lib/useConfirm";
import { LaunchPopover } from "@/components/molecules/LaunchPopover";
import { UsageWarningBadge } from "@/components/molecules/UsageWarningBadge";
import { WatchPopover } from "@/components/molecules/WatchPopover";
import { useUsageWarning } from "@/lib/useUsageWarning";
import { useNotificationWatcher } from "@/lib/useNotificationWatcher";
import { useGlobalStatusListener } from "@/lib/globalStatusListener";
import { useResizeMode } from "@/lib/useResizeMode";
import { useAppBootstrap } from "@/lib/useAppBootstrap";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import { StatusBar } from "@/components/atoms/StatusBar";
import { useWorkspaces, useActiveWorkspace, useActiveLayout, useBlockedSessionCount } from "@/store/workspaces";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { hostKeyFor, hasLiveAgentSessionsOnHost, confirmAccountSwitchIfNeeded } from "@/lib/accountSwitchWarning";
import type { LaunchOptions } from "@/lib/agents";
import { useBackend, DEFAULT_URL } from "@/store/backend";
import { useMachine } from "@/store/machine";
import { useMachines } from "@/store/machines";
import { canLaunchWorkspace, resolveHomeMachine } from "@/lib/workspaceMachine";
import { MachinePairingDialog } from "@/components/organisms/MachinePairingDialog";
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
  const addWatchSession = useWorkspaces((s) => s.addWatchSession);
  const runScript = useWorkspaces((s) => s.runScript);
  const addLogSession = useWorkspaces((s) => s.addLogSession);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const stepResize = useWorkspaces((s) => s.stepResize);
  const focusAdjacentPane = useWorkspaces((s) => s.focusAdjacentPane);
  const focusNextBlockedSession = useWorkspaces((s) => s.focusNextBlockedSession);
  const blockedSessionCount = useBlockedSessionCount();

  const activeWorkspace = useActiveWorkspace();
  const activeLayout = useActiveLayout();
  const activeSessionId = activeLayout?.activeSessionId;
  const isWorkbenchSpace = !!activeWorkspace && activeWorkspace.type !== "board";

  useThemeVars();
  const backendOnline = useBackend((s) => s.online);
  const backendUrl = useBackend((s) => s.url);
  // The backend is "configured" (and thus a real failure when down) only once the
  // user points it away from the default local URL — otherwise it's unused in 1.x.
  const backendConfigured = backendUrl !== DEFAULT_URL;
  const pairMachine = useMachine((s) => s.pair);
  const machineId = useMachine((s) => s.machineId);
  const machineLoaded = useMachine((s) => s.loaded);
  const machines = useMachines((s) => s.machines);
  const usageWarning = useUsageWarning();
  useAppBootstrap();
  // Treat as launchable until this machine's own id has loaded — otherwise
  // every workspace briefly (mis)reports "homed on another machine" during
  // the async pairing-state read at boot, even when it's homed right here.
  const canLaunch = useCallback(
    (ws: { remoteHost?: string; homeMachineId?: string | null }) =>
      !machineLoaded || canLaunchWorkspace(ws, machineId),
    [machineLoaded, machineId],
  );
  const canLaunchHere = !activeWorkspace || canLaunch(activeWorkspace);
  const homeMachine = resolveHomeMachine(machines, activeWorkspace?.homeMachineId);
  const { confirm: confirmQuit, confirmDialogJsx: quitConfirmDialogJsx } = useConfirm();
  const { requestClose: requestClosePane, confirmDialogJsx: closePaneConfirmDialogJsx } = useConfirmedPaneClose();
  const { confirm: confirmAccountSwitch, confirmDialogJsx: accountSwitchConfirmDialogJsx } = useConfirm();
  const hostActiveAccount = useClaudeAccounts((s) => s.hostActiveAccount);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState("general");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(true);
  const [fullscreenSessionId, setFullscreenSessionId] = useState<string | undefined>(undefined);
  // Pairing is a nudge, not a requirement — nothing in the app depends on
  // machineId yet, so a user must always be able to dismiss it rather than
  // get stuck if the backend isn't reachable at boot.
  const [pairingSkipped, setPairingSkipped] = useState(false);
  const [relayLaunching, setRelayLaunching] = useState(false);

  const openSettings = useCallback((tab?: string) => {
    setSettingsTab(tab ?? "general");
    setSettingsOpen(true);
  }, []);

  const requestRemoteLaunch = useCallback(async () => {
    const requestingMachineId = useMachine.getState().machineId;
    if (!activeId || !requestingMachineId) return;
    setRelayLaunching(true);
    try {
      const session = await useBackend.getState().client.relayLaunch(activeId, requestingMachineId);
      addWatchSession(activeId, session.id);
    } catch (err) {
      toast.error("Remote launch failed", {
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setRelayLaunching(false);
    }
  }, [activeId, addWatchSession]);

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
    canLaunchHere,
    addSession: launchAgentSession,
    addTerminalSession,
    deactivate,
    splitPane,
    focusAdjacentPane,
    closeSession,
    requestClosePane,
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

  // Keep the native window title in sync with the active session.
  useEffect(() => {
    const win = getCurrentWindow();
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
    const idx = leaves.indexOf(activeLeaf);
    const defaultLabel =
      activeSession.kind === "terminal" ? "SHELL" : `#${String(idx + 1).padStart(2, "0")}`;
    const label = activeSession.name ?? defaultLabel;
    const statusSuffix =
      activeSession.status === "blocked"
        ? " [!]"
        : activeSession.status === "exited"
        ? " [exited]"
        : "";
    void win.setTitle(`${label}${statusSuffix} · ${activeWorkspace.name}`);
  }, [activeWorkspace, activeLayout]);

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

  return (
    <main className="flex h-screen flex-col bg-background">
      <header data-tauri-drag-region className="flex h-9 shrink-0 items-center justify-between border-b border-border bg-card/60 px-3">
        <div className="flex items-center gap-3">
          {activeWorkspace ? (
            <>
              <span className="font-mono text-xs font-semibold">{activeWorkspace.name}</span>
              <span className="hidden font-mono text-[10px] text-muted-foreground/50 sm:block">
                {activeWorkspace.folder}
              </span>
            </>
          ) : (
            <span
              className="font-mono text-[10px] font-semibold tracking-[0.25em] uppercase"
              style={{ color: "var(--primary-dim)" }}
            >
              ATELIER
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {activeLayout && isWorkbenchSpace && (
            <>
              {canLaunchHere ? (
                <>
                  <UsageWarningBadge indicator={usageWarning} />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="New terminal session (Ctrl+Shift+S)"
                    onClick={() => activeId && addTerminalSession(activeId)}
                  >
                    <SquareTerminal className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="New session (Ctrl+Shift+T)"
                    onClick={() => activeId && void launchAgentSession(activeId)}
                  >
                    <Plus className="size-4" />
                  </Button>
                  {activeId && (
                    <LaunchPopover
                      agentId={activeWorkspace?.agentId ?? "claude"}
                      defaults={activeWorkspace?.launchDefaults ?? {}}
                      onLaunch={(opts) => void launchAgentSession(activeId, opts)}
                      onSaveDefault={(opts) => updateLaunchDefaults(activeId, opts)}
                    />
                  )}
                </>
              ) : homeMachine?.online ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="font-mono text-[10px] text-muted-foreground/60"
                  title={
                    machineId
                      ? `Trigger a session on ${homeMachine.name} and watch it from here`
                      : "This machine isn't paired yet — pair it to request a remote launch"
                  }
                  disabled={relayLaunching || !machineId}
                  onClick={() => void requestRemoteLaunch()}
                >
                  <Radio className="size-3.5" />
                  {relayLaunching ? "Requesting…" : `Request remote launch (${homeMachine.name})`}
                </Button>
              ) : (
                <span
                  className="font-mono text-[10px] text-muted-foreground/60"
                  title={
                    homeMachine
                      ? `Homed on ${homeMachine.name} (offline) — launch from that machine`
                      : "Homed on another machine — launch from that machine"
                  }
                >
                  Homed on {homeMachine?.name ?? "another machine"}
                </span>
              )}
              {activeId && (
                <WatchPopover
                  workspaceId={activeId}
                  onWatch={(sessionId) => addWatchSession(activeId, sessionId)}
                />
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                title="Open preview pane"
                onClick={() => {
                  if (!activeId) return;
                  setPanelCollapsed(false);
                  openPreviewPane(activeId);
                }}
              >
                <Globe className="size-4" />
              </Button>
            </>
          )}
          {isWorkbenchSpace && (
            <Button
              variant="ghost"
              size="icon-sm"
              title={panelCollapsed ? "Show panel" : "Hide panel"}
              onClick={() => setPanelCollapsed((c) => !c)}
            >
              {panelCollapsed ? <PanelRightOpen className="size-4" /> : <PanelRightClose className="size-4" />}
            </Button>
          )}
          {blockedSessionCount > 0 && (
            <button
              type="button"
              onClick={focusNextBlockedSession}
              title="Cycle to the next session that needs you"
              className="rounded bg-signal-amber-glow px-1.5 py-0.5 font-mono text-[10px] font-semibold text-signal-amber transition-colors hover:brightness-110"
            >
              {blockedSessionCount} need{blockedSessionCount === 1 ? "s" : ""} you
            </button>
          )}
          <NotificationCenter />
          <Button
            variant="ghost"
            size="icon-sm"
            title="Keyboard shortcuts (?)"
            onClick={() => setShortcutsOpen(true)}
          >
            <CircleHelp className="size-4" />
          </Button>
          <WindowControls />
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          onNewWorkspace={deactivate}
          width={effectiveSidebarWidth}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onOpenSettings={openSettings}
        />
        {!sidebarCollapsed && <ResizeHandle onResize={handleSidebarResize} />}

        <section className="relative flex flex-1 flex-col overflow-hidden">
          <ActivityDigestPanel />
          <div
            className={`absolute inset-0 z-40 transition-[opacity,transform] duration-150 ${settingsOpen ? "opacity-100 translate-y-0" : "opacity-0 pointer-events-none translate-y-2"}`}
            aria-hidden={!settingsOpen}
          >
            <SettingsScreen
              onClose={() => { setSettingsOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }}
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
            />
          </div>

          {/* terminal area */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#050811]">
            {!loaded ? (
              <div className="flex h-full w-full items-center justify-center font-mono text-xs text-muted-foreground/30 tracking-widest">
                LOADING…
              </div>
            ) : (
              <>
                {/* Launcher — shown when no workspace is active */}
                {!activeId && (
                  <NewWorkspacePage
                    onOpenSettings={() => openSettings()}
                  />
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
                    className="pointer-events-none absolute left-3 top-3 z-[100] flex items-center gap-1.5 rounded border bg-card/95 px-2 py-1 font-mono text-[9px] tracking-widest shadow-lg backdrop-blur-sm"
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
                      canLaunch={canLaunch}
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
              backendConnected={backendOnline}
              backendConfigured={backendConfigured}
              blockedCount={blockedSessionCount}
            />

          </div>
        </section>

        {isWorkbenchSpace && !panelCollapsed && (
          <>
            <ResizeHandle onResize={handlePanelResize} />
            <ErrorBoundary label="Panel error">
              <WorkspacePanel
                workspaceId={activeWorkspace.id}
                folder={activeWorkspace.folder}
                remoteHost={activeWorkspace.remoteHost}
                width={panelWidth}
                activeSessionId={activeSessionId}
                onRunScript={(spec) => { if (activeId) runScript(activeId, spec); }}
                onRunLog={(spec) => { if (activeId) addLogSession(activeId, spec); }}
              />
            </ErrorBoundary>
          </>
        )}
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => { setPaletteOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }}
        onSelectWorkspace={(id) => { openWorkspace(id); setPaletteOpen(false); }}
        onNewWorkspace={() => { deactivate(); setPaletteOpen(false); }}
        onOpenSettings={() => { openSettings(); setPaletteOpen(false); }}
        onShowShortcuts={() => { setShortcutsOpen(true); setPaletteOpen(false); }}
        sessionActionsEnabled={isWorkbenchSpace && canLaunchHere && !!activeId}
        hasFocusedSession={!!activeSessionId}
        onNewTerminalSession={withActiveWorkspace(addTerminalSession)}
        onNewAgentSession={withActiveWorkspace(addSession)}
        onSplitHorizontal={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "horizontal", "agent"))}
        onSplitVertical={withFocusedSession((wsId, sessionId) => splitPane(wsId, sessionId, "vertical", "agent"))}
        onCloseFocusedPane={closeFocusedPaneFromPalette}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => { setShortcutsOpen(false); if (activeSessionId) window.dispatchEvent(new Event(`focus-terminal:${activeSessionId}`)); }} />
      <MachinePairingDialog
        open={backendConfigured && machineLoaded && !machineId && !pairingSkipped}
        onPair={pairMachine}
        onSkip={() => setPairingSkipped(true)}
      />
      {quitConfirmDialogJsx}
      {closePaneConfirmDialogJsx}
      {accountSwitchConfirmDialogJsx}
      <Toaster position="bottom-right" />
    </main>
  );
}

export default App;
