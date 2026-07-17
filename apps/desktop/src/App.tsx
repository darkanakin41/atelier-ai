import { useEffect, useCallback, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  DndContext,
  PointerSensor,
  closestCenter,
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
import { PaneTreeView } from "@/components/organisms/PaneTreeView";
import { collectLeaves } from "@/lib/paneTree";
import { computeDropZone } from "@/lib/dropZone";
import { deriveSessionTitle } from "@/lib/sessionTitle";
import { useConfirmedPaneClose } from "@/lib/useConfirmedPaneClose";
import { ErrorBoundary } from "@/components/atoms/ErrorBoundary";
import { NewWorkspacePage } from "@/components/NewWorkspacePage";
import { SessionPane } from "@/components/SessionPane";
import { SettingsScreen } from "@/components/organisms/SettingsScreen";
import { CommandPalette } from "@/components/organisms/CommandPalette";
import { BoardView } from "@/components/organisms/BoardView";
import { ShortcutsModal } from "@/components/organisms/ShortcutsModal";
import { NotificationCenter } from "@/components/organisms/NotificationCenter";
import { useNotifications, buildNotificationEvent } from "@/store/notifications";
import { AGENTS, buildCommand, buildTerminalCommand } from "@/lib/agents";
import { resolveClaudeSessionArg, shouldMarkClaudeSessionStarted } from "@/lib/claudeSession";
import { useConfirm } from "@/lib/useConfirm";
import { LaunchPopover } from "@/components/molecules/LaunchPopover";
import { WatchPopover } from "@/components/molecules/WatchPopover";
import { remoteStatusFilePath } from "@/lib/statusFile";
import { useNotificationWatcher } from "@/lib/useNotificationWatcher";
import { useResizeMode } from "@/lib/useResizeMode";
import { useAppBootstrap } from "@/lib/useAppBootstrap";
import { useGlobalShortcuts } from "@/lib/useGlobalShortcuts";
import { useTrayLifecycle } from "@/lib/useTrayLifecycle";
import { StatusBar } from "@/components/atoms/StatusBar";
import { useWorkspaces, useActiveWorkspace, useActiveLayout } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useClaudeAccounts } from "@/store/claudeAccounts";
import { hostKeyFor, hasLiveAgentSessionsOnHost, confirmAccountSwitchIfNeeded } from "@/lib/accountSwitchWarning";
import type { LaunchOptions } from "@/lib/agents";
import { useBackend, DEFAULT_URL } from "@/store/backend";
import { useMachine } from "@/store/machine";
import { useMachines } from "@/store/machines";
import { canLaunchWorkspace, resolveHomeMachine } from "@/lib/workspaceMachine";
import { MachinePairingDialog } from "@/components/organisms/MachinePairingDialog";
import { WindowControls } from "@/components/molecules/WindowControls";

function App() {
  useNotificationWatcher();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const layouts = useWorkspaces((s) => s.layouts);
  const loaded = useWorkspaces((s) => s.loaded);
  const addSession = useWorkspaces((s) => s.addSession);
  const addTerminalSession = useWorkspaces((s) => s.addTerminalSession);
  const closeSession = useWorkspaces((s) => s.closeSession);
  const focusSession = useWorkspaces((s) => s.focusSession);
  const splitPane = useWorkspaces((s) => s.splitPane);
  const dropSession = useWorkspaces((s) => s.dropSession);
  const openWorkspace = useWorkspaces((s) => s.open);
  const applySessionEvent = useWorkspaces((s) => s.applySessionEvent);
  const renameSession = useWorkspaces((s) => s.renameSession);
  const applyDerivedTitle = useWorkspaces((s) => s.applyDerivedTitle);
  const updateLiveCwd = useWorkspaces((s) => s.updateLiveCwd);
  const markShellReady = useWorkspaces((s) => s.markShellReady);
  const resetSession = useWorkspaces((s) => s.resetSession);
  const flagSession = useWorkspaces((s) => s.flagSession);
  const muteSession = useWorkspaces((s) => s.muteSession);
  const markClaudeSessionStarted = useWorkspaces((s) => s.markClaudeSessionStarted);
  const markSessionAccount = useWorkspaces((s) => s.markSessionAccount);
  const deactivate = useWorkspaces((s) => s.deactivate);
  const updateLaunchDefaults = useWorkspaces((s) => s.updateLaunchDefaults);
  const addWatchSession = useWorkspaces((s) => s.addWatchSession);
  const runScript = useWorkspaces((s) => s.runScript);
  const openPreviewPane = useWorkspaces((s) => s.openPreviewPane);
  const stepResize = useWorkspaces((s) => s.stepResize);
  const focusAdjacentPane = useWorkspaces((s) => s.focusAdjacentPane);

  const activeWorkspace = useActiveWorkspace();
  const activeLayout = useActiveLayout();
  const activeSessionId = activeLayout?.activeSessionId;
  const isWorkbenchSpace = !!activeWorkspace && activeWorkspace.type !== "board";

  const terminalFontSize = useSettings((s) => s.terminalFontSize);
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
  const [sidebarWidth, setSidebarWidth] = useState(208);
  const [panelWidth, setPanelWidth] = useState(176);
  const COLLAPSED_SIDEBAR_WIDTH = 48;
  const effectiveSidebarWidth = sidebarCollapsed ? COLLAPSED_SIDEBAR_WIDTH : sidebarWidth;

  const handleSidebarResize = useCallback((delta: number) => {
    setSidebarWidth((w) => Math.max(140, Math.min(400, w + delta)));
  }, []);

  const handlePanelResize = useCallback((delta: number) => {
    setPanelWidth((w) => Math.max(120, Math.min(Math.floor(window.innerWidth / 2), w - delta)));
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
        hasLiveSessionsOnHost: hasLiveAgentSessionsOnHost(workspaces, layouts, hostKey, wsId),
        confirm: confirmAccountSwitch,
      });
      if (!proceed) return;
      if (opts) addSession(wsId, opts);
      else addSession(wsId);
    },
    [workspaces, layouts, hostActiveAccount, confirmAccountSwitch, addSession],
  );

  const handleShortcut = useGlobalShortcuts({
    activeId,
    activeLayout,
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
    getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => { if (focused) focusActiveTerminal(); })
      .then((fn) => { unlisten = fn; });

    return () => { unlisten?.(); };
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

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id || !activeId) return;
    const translated = active.rect.current.translated;
    if (!translated) return;
    const zone = computeDropZone(over.rect, translated);
    dropSession(activeId, String(active.id), String(over.id), zone);
  }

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
              style={{ color: "var(--amber-dim)" }}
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
                onClick={() => activeId && openPreviewPane(activeId)}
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
          onOpenSettings={(tab) => { setSettingsTab(tab ?? "general"); setSettingsOpen(true); }}
        />
        {!sidebarCollapsed && <ResizeHandle onResize={handleSidebarResize} />}

        <section className="relative flex flex-1 flex-col overflow-hidden">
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
                {!activeId && <NewWorkspacePage />}

                {/*
                 * All workspace sessions are rendered here always.
                 * Active workspace is visible; others use visibility:hidden so
                 * their DOM/PTY stays alive without unmounting between switches.
                 */}
                {resizeMode && activeLayout && (
                  <div
                    className="pointer-events-none absolute left-3 top-3 z-[100] flex items-center gap-1.5 rounded border bg-card/95 px-2 py-1 font-mono text-[9px] tracking-widest shadow-lg backdrop-blur-sm"
                    style={{
                      borderColor: "color-mix(in srgb, var(--amber) 45%, transparent)",
                      color: "var(--amber)",
                    }}
                  >
                    <span
                      className="inline-block size-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: "var(--amber)", boxShadow: "0 0 4px var(--amber-glow)" }}
                    />
                    RESIZE MODE · h/l width · j/k height · esc exit
                  </div>
                )}

                {Object.entries(layouts).map(([wsId, layout]) => {
                  const isActiveWs = wsId === activeId;
                  const ws = workspaces.find((w) => w.id === wsId);
                  if (!ws) return null;
                  if (ws.type === "board") {
                    return (
                      <div
                        key={wsId}
                        className={`absolute inset-0 ${isActiveWs ? "" : "invisible pointer-events-none"}`}
                        aria-hidden={!isActiveWs}
                      >
                        <BoardView workspaceId={wsId} mode="saved" />
                      </div>
                    );
                  }
                  const leaves = collectLeaves(layout.root);
                  const fsId = leaves.some((l) => l.session.sessionId === fullscreenSessionId)
                    ? fullscreenSessionId
                    : undefined;
                  return (
                    <DndContext
                      key={wsId}
                      sensors={sensors}
                      collisionDetection={closestCenter}
                      onDragEnd={isActiveWs ? handleDragEnd : () => {}}
                    >
                      <div
                        className={`absolute inset-0 gap-1 p-1 ${isActiveWs ? "flex" : "invisible pointer-events-none flex"}`}
                        aria-hidden={!isActiveWs}
                      >
                        {!layout.root ? (
                          <div className="flex h-full w-full flex-col items-center justify-center gap-4">
                            <p className="font-mono text-xs tracking-widest text-muted-foreground/40 uppercase">
                              No active sessions
                            </p>
                            {canLaunch(ws) ? (
                              <div className="flex items-center gap-2">
                                <Button variant="outline" size="sm" onClick={() => void launchAgentSession(wsId)}>
                                  <Plus className="size-3.5" /> New session
                                </Button>
                                <Button variant="outline" size="sm" onClick={() => addTerminalSession(wsId)}>
                                  <SquareTerminal className="size-3.5" /> New terminal session
                                </Button>
                              </div>
                            ) : (
                              <p className="font-mono text-[10px] text-muted-foreground/60">
                                Homed on {resolveHomeMachine(machines, ws.homeMachineId)?.name ?? "another machine"} — launch from that machine
                              </p>
                            )}
                          </div>
                        ) : (
                          <PaneTreeView
                            node={layout.root}
                            workspaceId={wsId}
                            fullscreenId={fsId}
                            renderLeaf={(leaf) => {
                              const session = leaf.session;
                              const index = leaves.indexOf(leaf);
                              const ptyId = `${session.sessionId}:${session.epoch ?? 0}`;
                              const isAgentSession = session.kind === "agent";
                              const remoteStatus =
                                isAgentSession && ws.remoteHost ? remoteStatusFilePath(ptyId) : undefined;
                              const cmd =
                                session.kind === "terminal"
                                  ? buildTerminalCommand(ws.folder, ws.remoteHost)
                                  : session.kind === "watch"
                                    ? { command: "", args: [] as string[], cwd: undefined }
                                    : session.kind === "script"
                                      ? { command: session.scriptCommand ?? "", args: session.scriptArgs ?? [], cwd: session.scriptCwd }
                                      : session.kind === "preview" || session.kind === "file"
                                        ? { command: "", args: [] as string[], cwd: undefined }
                                        : buildCommand(
                                            ws.agentId, ws.folder, ws.remoteHost, remoteStatus,
                                            session.launchOptions, session.initialPrompt,
                                            resolveClaudeSessionArg(session),
                                          );
                              return (
                                <SessionPane
                                  key={`${session.sessionId}:${session.epoch ?? 0}`}
                                  session={session}
                                  index={index}
                                  isActive={session.sessionId === layout.activeSessionId && isActiveWs}
                                  workspaceId={wsId}
                                  ptyId={ptyId}
                                  command={cmd.command}
                                  args={cmd.args}
                                  cwd={cmd.cwd}
                                  agentId={ws.agentId}
                                  remoteHost={ws.remoteHost}
                                  statusPath={remoteStatus}
                                  accountId={ws.accountId}
                                  fontSize={terminalFontSize}
                                  isFullscreen={session.sessionId === fsId}
                                  hidden={!!fsId && session.sessionId !== fsId}
                                  visible={isActiveWs && (!fsId || session.sessionId === fsId)}
                                  onSplit={(direction) => { if (canLaunch(ws)) splitPane(wsId, session.sessionId, direction, "agent"); }}
                                  onToggleFullscreen={() =>
                                    setFullscreenSessionId((cur) =>
                                      cur === session.sessionId ? undefined : session.sessionId,
                                    )
                                  }
                                  onReset={() => resetSession(wsId, session.sessionId)}
                                  onFocus={() => {
                                    if (!isActiveWs) return;
                                    focusSession(wsId, session.sessionId);
                                    applySessionEvent(wsId, session.sessionId, "focused");
                                  }}
                                  onClose={() => {
                                    setFullscreenSessionId((cur) =>
                                      cur === session.sessionId ? undefined : cur,
                                    );
                                    closeSession(wsId, session.sessionId);
                                  }}
                                  onExit={(code, elapsedMs) => {
                                    applySessionEvent(wsId, session.sessionId, "exited");
                                    const label = session.name ?? (session.kind === "terminal" ? "Shell" : `Session #${String(index + 1).padStart(2, "0")}`);
                                    useNotifications.getState().push(
                                      buildNotificationEvent({
                                        type: "exited",
                                        workspaceId: wsId,
                                        paneId: session.sessionId,
                                        workspaceName: ws.name,
                                        label,
                                        status: `Exited (code ${code})`,
                                      }),
                                    );
                                    // A clean (code 0) exit is expected — the inline
                                    // "[process exited]" line is enough; skip the toast.
                                    if (code === 0) return;
                                    // An agent that dies almost immediately usually means its
                                    // binary isn't installed / on PATH — say so, actionably.
                                    if (session.kind === "agent" && elapsedMs < 10_000) {
                                      const agentLabel = AGENTS[ws.agentId]?.label ?? "Agent";
                                      toast.error(`${agentLabel} exited immediately`, {
                                        description: "Is `claude` installed and on PATH?",
                                        duration: 8000,
                                      });
                                    } else {
                                      toast(`${label} exited (code ${code})`, { description: ws.name, duration: 4000 });
                                    }
                                  }}
                                  onEvent={(ev) => applySessionEvent(wsId, session.sessionId, ev)}
                                  env={ws.env}
                                  onRename={(name) => renameSession(wsId, session.sessionId, name)}
                                  onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}
                                  onMute={(muted) => muteSession(wsId, session.sessionId, muted)}
                                  onTitleDetected={
                                    session.kind === "agent" && !session.name
                                      ? (title) => {
                                          const derived = deriveSessionTitle(title);
                                          if (derived) applyDerivedTitle(wsId, session.sessionId, derived);
                                        }
                                      : undefined
                                  }
                                  onCwdChange={(cwd) => updateLiveCwd(wsId, session.sessionId, cwd)}
                                  onShellReady={() => {
                                    markShellReady(wsId, session.sessionId);
                                    if (ws.accountId) markSessionAccount(wsId, session.sessionId, ws.accountId);
                                  }}
                                  onFirstSubmit={
                                    shouldMarkClaudeSessionStarted(session)
                                      ? () => markClaudeSessionStarted(wsId, session.sessionId)
                                      : undefined
                                  }
                                  onShortcut={isActiveWs ? handleShortcut : () => false}
                                />
                              );
                            }}
                          />
                        )}
                      </div>
                    </DndContext>
                  );
                })}
              </>
            )}
          </div>

            <StatusBar
              sessionCount={activeLayout ? collectLeaves(activeLayout.root).length : 0}
              activeModel={activeWorkspace?.launchDefaults?.model}
              backendConnected={backendOnline}
              backendConfigured={backendConfigured}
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
                onRunScript={(spec) => { if (activeId) runScript(activeId, spec); }}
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
        onOpenSettings={() => { setSettingsTab("general"); setSettingsOpen(true); setPaletteOpen(false); }}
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
