import { memo, useLayoutEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { Plus, SquareTerminal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Eyebrow } from "@/components/atoms/Eyebrow";
import { PaneTreeView } from "@/components/organisms/PaneTreeView";
import { SessionPane } from "@/components/SessionPane";
import { SessionStrip, type SessionStripItem } from "@/components/organisms/SessionStrip";
import { basename } from "@/lib/basename";
import { closePane } from "@/lib/closePane";
import { sessionLabel } from "@/lib/sessionLabel";
import { collectLeaves } from "@/lib/paneTree";
import { deriveSessionTitle } from "@/lib/sessionTitle";
import { remoteStatusFilePath, remoteRootPidFilePath } from "@/lib/statusFile";
import { AGENTS, composePrompt, type AgentId, type LaunchOptions } from "@/lib/agents";
import { isMultiRoot } from "@/lib/multiRootContext";
import { relaunchChat } from "@/lib/chatSession";
import { isChatSession } from "@/lib/chat";
import { sessionAgentId } from "@/lib/sessionAgent";
import { resolveSessionCommand, supportsRemoteBackgroundShellDetection } from "@/lib/resolveSessionCommand";
import { useMultiRootContext } from "@/lib/useMultiRootContext";
import { shouldMarkClaudeSessionStarted } from "@/lib/claudeSession";
import { shouldMarkAgentSessionStarted } from "@/lib/agentSession";
import { ptyIdFor } from "@/lib/workspaceTypes";
import { resolveInheritedEnv } from "@/lib/resolveInheritedConfig";
import { findProfile, withClaudeConfigDir } from "@/lib/claudeProfiles";
import { useHostProfiles } from "@/store/claudeAccounts";
import { useWorkspaces, type Workspace, type WorkspaceLayout } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import { useSettings } from "@/store/settings";
import { useSessionStats } from "@/store/sessionStats";
import { statsSessionId, summarizeSessionStats } from "@/lib/sessionStats";

function agentLabelOf(id: AgentId): string {
  return AGENTS[id]?.label ?? "Agent";
}

type Props = {
  wsId: string;
  ws: Workspace;
  layout: WorkspaceLayout;
  isActiveWs: boolean;
  covered: boolean;
  fullscreenSessionId: string | undefined;
  setFullscreenSessionId: Dispatch<SetStateAction<string | undefined>>;
  sensors: Parameters<typeof DndContext>[0]["sensors"];
  handleDragEnd: (event: DragEndEvent) => void;
  launchAgentSession: (wsId: string, opts?: LaunchOptions, agentId?: AgentId) => Promise<void>;
  handleShortcut: (e: KeyboardEvent) => boolean;
};

// Extracted from App's per-workspace render so React.memo can skip the whole
// subtree — including the collectLeaves() pane-tree walk — for any workspace
// whose `layout` reference didn't change on a given store update (every
// mutating workspaces-store action replaces the wholesale `layouts` map, so
// App re-renders on any PTY event in any open workspace; without this memo
// every open workspace re-walks its pane tree on every such event).
export const WorkspacePaneLayer = memo(function WorkspacePaneLayer({
  wsId,
  ws,
  layout,
  isActiveWs,
  covered,
  fullscreenSessionId,
  setFullscreenSessionId,
  sensors,
  handleDragEnd,
  launchAgentSession,
  handleShortcut,
}: Props) {
  const addTerminalSession = useWorkspaces((s) => s.addTerminalSession);
  const splitPane = useWorkspaces((s) => s.splitPane);
  const focusSession = useWorkspaces((s) => s.focusSession);
  const applySessionEvent = useWorkspaces((s) => s.applySessionEvent);
  const renameSession = useWorkspaces((s) => s.renameSession);
  const applyDerivedTitle = useWorkspaces((s) => s.applyDerivedTitle);
  const updateLiveCwd = useWorkspaces((s) => s.updateLiveCwd);
  const markShellReady = useWorkspaces((s) => s.markShellReady);
  const resetSession = useWorkspaces((s) => s.resetSession);
  const flagSession = useWorkspaces((s) => s.flagSession);
  const muteSession = useWorkspaces((s) => s.muteSession);
  const setHandoffNote = useWorkspaces((s) => s.setHandoffNote);
  const markClaudeSessionStarted = useWorkspaces((s) => s.markClaudeSessionStarted);
  const markAgentSessionStarted = useWorkspaces((s) => s.markAgentSessionStarted);
  const terminalFontSize = useSettings((s) => s.terminalFontSize);
  const statsById = useSessionStats((s) => s.byId);
  const project = useProjects((s) => s.projects.find((p) => p.id === ws.projectId));
  const effectiveEnv = useMemo(() => resolveInheritedEnv(project?.env, ws.env), [project?.env, ws.env]);
  const profiles = useHostProfiles(ws.remoteHost);
  // One env object per config dir, so SessionPane's `env` identity check
  // doesn't see a fresh object on every render of this layer.
  const envFor = useMemo(() => {
    const cache = new Map<string, Record<string, string> | undefined>();
    return (configDir: string | undefined) => {
      if (!configDir) return effectiveEnv;
      if (!cache.has(configDir)) cache.set(configDir, withClaudeConfigDir(effectiveEnv, configDir));
      return cache.get(configDir);
    };
  }, [effectiveEnv]);
  const combinedContext = useMultiRootContext(ws.folder, ws.folders);
  const defaultAgentLabel = agentLabelOf(ws.agentId);

  const leaves = useMemo(() => collectLeaves(layout.root), [layout.root]);
  const stripItems = useMemo<SessionStripItem[]>(
    () =>
      leaves.map((leaf, index) => {
        const session = leaf.session;
        const agentId = sessionAgentId(session, ws.agentId);
        const statsId = statsSessionId(session, agentId);
        const stats = statsId ? statsById[statsId] : null;
        const summary = stats ? summarizeSessionStats(stats, Date.now(), session.status === "working") : null;
        return {
          sessionId: session.sessionId,
          label: sessionLabel(session, index),
          kind: session.kind,
          status: session.status,
          agentLabel: agentLabelOf(agentId),
          contextPercent: summary?.context?.pct,
          flagged: session.flagged,
          unread: session.unread,
        };
      }),
    [leaves, ws.agentId, statsById],
  );

  const fsId = leaves.some((l) => l.session.sessionId === fullscreenSessionId)
    ? fullscreenSessionId
    : undefined;

  // Not every webview moves focus off an element that becomes invisible, and the
  // keys would go on to an agent nobody sees.
  const layerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!isActiveWs && focused instanceof HTMLElement && layerRef.current?.contains(focused)) focused.blur();
  }, [isActiveWs]);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={isActiveWs ? handleDragEnd : () => {}}
    >
      {/* An inactive layer keeps its size, so its terminals follow a window resize.
          It sits outside the clipped pane area because xterm stops drawing a
          terminal that is out of view, but not one that is only invisible. */}
      <div
        ref={layerRef}
        className={`absolute inset-0 flex flex-col gap-1 p-1 ${isActiveWs ? "" : "invisible pointer-events-none translate-x-full"}`}
        aria-hidden={!isActiveWs}
      >
        <Eyebrow as="h1" className="sr-only">{ws.name}</Eyebrow>
        {layout.root && (
          <SessionStrip
            items={stripItems}
            activeSessionId={layout.activeSessionId}
            onSelect={(sessionId) => {
              focusSession(wsId, sessionId);
              applySessionEvent(wsId, sessionId, "focused");
            }}
            onNewAgent={isActiveWs ? (agentId) => void launchAgentSession(wsId, undefined, agentId) : undefined}
            defaultAgentId={ws.agentId}
            onNewTerminal={isActiveWs ? () => addTerminalSession(wsId) : undefined}
          />
        )}
        {!layout.root ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-4">
            <p className="font-mono text-xs tracking-widest text-subtle-foreground uppercase">
              {`Ready. Start ${defaultAgentLabel} in ${basename(ws.folder)}.`}
            </p>
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => void launchAgentSession(wsId)}>
                <Plus className="size-3.5" /> Start agent
              </Button>
              <Button variant="outline" size="sm" onClick={() => addTerminalSession(wsId)}>
                <SquareTerminal className="size-3.5" /> New terminal
              </Button>
            </div>
          </div>
        ) : (
          <div className="relative flex min-h-0 flex-1">
          <PaneTreeView
            node={layout.root}
            workspaceId={wsId}
            fullscreenId={fsId}
            renderLeaf={(leaf) => {
              const session = leaf.session;
              const index = leaves.indexOf(leaf);
              const ptyId = ptyIdFor(session);
              const isAgentSession = session.kind === "agent";
              const agentId = sessionAgentId(session, ws.agentId);
              const agentLabel = agentLabelOf(agentId);
              const isRemoteAgentSession = isAgentSession && !!ws.remoteHost;
              const remoteStatus = isRemoteAgentSession ? remoteStatusFilePath(ptyId) : undefined;
              // Unlike remoteStatus (agent-only), background-shell detection
              // (#447) applies to both interactive remote session kinds —
              // see supportsRemoteBackgroundShellDetection's own comment for
              // why this must match resolveSessionCommand's identical gate.
              const remoteRootPid =
                ws.remoteHost && supportsRemoteBackgroundShellDetection(session.kind)
                  ? remoteRootPidFilePath(ptyId)
                  : undefined;
              // CLAUDE_CONFIG_DIR is Claude Code's own variable — other agents ignore it.
              const claudeConfigDir =
                isAgentSession && agentId === "claude"
                  ? findProfile(profiles, session.launchOptions?.accountId)?.configDir
                  : undefined;
              const env = envFor(claudeConfigDir);
              const cmd = resolveSessionCommand({ ...ws, combinedContext, env }, session, remoteStatus);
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
                  cwd={isChatSession(session) ? ws.folder : cmd.cwd}
                  stdin={cmd.stdin}
                  agentId={agentId}
                  remoteHost={ws.remoteHost}
                  firstMessage={composePrompt(session.initialPrompt, isMultiRoot(ws.folders) ? combinedContext : undefined)}
                  onRelaunch={(chat) => void relaunchChat(wsId, session, chat, ws.remoteHost)}
                  statusPath={remoteStatus}
                  rootPidPath={remoteRootPid}
                  claudeConfigDir={claudeConfigDir}
                  fontSize={terminalFontSize}
                  isFullscreen={session.sessionId === fsId}
                  hidden={!!fsId && session.sessionId !== fsId}
                  inActiveWorkspace={isActiveWs}
                  covered={covered}
                  visible={isActiveWs && (!fsId || session.sessionId === fsId)}
                  onSplit={(direction) => splitPane(wsId, session.sessionId, direction, "agent")}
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
                    closePane(wsId, session.sessionId);
                  }}
                  onExit={(code, elapsedMs) => {
                    applySessionEvent(wsId, session.sessionId, "exited", code);
                    // useNotificationWatcher covers the other workspaces, with
                    // the user's settings. Read now: the terminal keeps the
                    // callback it was mounted with.
                    if (useWorkspaces.getState().activeId !== wsId) return;
                    const label = sessionLabel(session, index);
                    // A clean (code 0) exit is expected — the inline
                    // "[process exited]" line is enough; skip the toast.
                    if (code === 0) return;
                    // The PATH diagnosis doesn't fit a remote session's own
                    // launch-script failures (bad path, ssh auth) — point at
                    // the terminal instead of misnaming the cause (#461).
                    if (session.kind === "agent" && elapsedMs < 10_000) {
                      toast.error(`${agentLabel} exited immediately`, {
                        description: isRemoteAgentSession
                          ? "Check the terminal for why — a failed connection, workspace path, or missing remote install can all exit this fast."
                          : `Is \`${agentLabel}\` installed and on PATH?`,
                        duration: 8000,
                      });
                    } else {
                      toast(`${label} exited (code ${code ?? "unknown"})`, { description: ws.name, duration: 4000 });
                    }
                  }}
                  onEvent={(ev) => applySessionEvent(wsId, session.sessionId, ev)}
                  env={env}
                  onRename={(name) => renameSession(wsId, session.sessionId, name)}
                  onFlag={(flagged) => flagSession(wsId, session.sessionId, flagged)}
                  onMute={(muted) => muteSession(wsId, session.sessionId, muted)}
                  onSetHandoffNote={(note) => setHandoffNote(wsId, session.sessionId, note)}
                  onTitleDetected={
                    session.kind === "agent" && !session.name
                      ? (title) => {
                          const derived = deriveSessionTitle(title);
                          if (derived) applyDerivedTitle(wsId, session.sessionId, derived);
                        }
                      : undefined
                  }
                  onCwdChange={(cwd) => updateLiveCwd(wsId, session.sessionId, cwd)}
                  onShellReady={() => markShellReady(wsId, session.sessionId)}
                  onFirstSubmit={(() => {
                    // Every agent-kind session carries a claudeSessionId (see makeSession),
                    // so marksClaude is also true for a Pi pane here — harmless, since
                    // buildSessionArgs never emits a session flag for an agent without
                    // sessionResume, leaving claudeSessionStarted dead state.
                    const marksClaude = shouldMarkClaudeSessionStarted(session);
                    const marksAgent =
                      !!AGENTS[agentId]?.capabilities.discoverSessionFlag &&
                      shouldMarkAgentSessionStarted(session);
                    if (!marksClaude && !marksAgent) return undefined;
                    return () => {
                      if (marksClaude) markClaudeSessionStarted(wsId, session.sessionId);
                      if (marksAgent) markAgentSessionStarted(wsId, session.sessionId);
                    };
                  })()}
                  onShortcut={isActiveWs ? handleShortcut : () => false}
                />
              );
            }}
          />
          </div>
        )}
      </div>
    </DndContext>
  );
});
