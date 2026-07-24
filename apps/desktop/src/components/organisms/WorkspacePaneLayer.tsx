import { memo, useMemo, type Dispatch, type SetStateAction } from "react";
import { DndContext, closestCenter, type DragEndEvent } from "@dnd-kit/core";
import { Plus, SquareTerminal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PaneTreeView } from "@/components/organisms/PaneTreeView";
import { BoardView } from "@/components/organisms/BoardView";
import { SessionPane } from "@/components/SessionPane";
import { collectLeaves } from "@/lib/paneTree";
import { deriveSessionTitle } from "@/lib/sessionTitle";
import { remoteStatusFilePath } from "@/lib/statusFile";
import { AGENTS, type LaunchOptions } from "@/lib/agents";
import { resolveSessionCommand } from "@/lib/resolveSessionCommand";
import { useMultiRootContext } from "@/lib/useMultiRootContext";
import { shouldMarkClaudeSessionStarted } from "@/lib/claudeSession";
import { shouldMarkAgentSessionStarted } from "@/lib/agentSession";
import { resolveHomeMachine } from "@/lib/workspaceMachine";
import { derivePtyBackendSessionId } from "@/lib/ptyBackendSessionId";
import { ptyIdFor } from "@/lib/workspaceTypes";
import { useWorkspaces, type Workspace, type WorkspaceLayout } from "@/store/workspaces";
import { useSettings } from "@/store/settings";
import { useMachines } from "@/store/machines";
import { useBackend } from "@/store/backend";
import { useNotifications, buildNotificationEvent } from "@/store/notifications";

type Props = {
  wsId: string;
  ws: Workspace;
  layout: WorkspaceLayout;
  isActiveWs: boolean;
  fullscreenSessionId: string | undefined;
  setFullscreenSessionId: Dispatch<SetStateAction<string | undefined>>;
  sensors: Parameters<typeof DndContext>[0]["sensors"];
  handleDragEnd: (event: DragEndEvent) => void;
  canLaunch: (ws: { remoteHost?: string; homeMachineId?: string | null }) => boolean;
  launchAgentSession: (wsId: string, opts?: LaunchOptions) => Promise<void>;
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
  fullscreenSessionId,
  setFullscreenSessionId,
  sensors,
  handleDragEnd,
  canLaunch,
  launchAgentSession,
  handleShortcut,
}: Props) {
  const addTerminalSession = useWorkspaces((s) => s.addTerminalSession);
  const splitPane = useWorkspaces((s) => s.splitPane);
  const closeSession = useWorkspaces((s) => s.closeSession);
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
  const markSessionAccount = useWorkspaces((s) => s.markSessionAccount);
  const terminalFontSize = useSettings((s) => s.terminalFontSize);
  const machines = useMachines((s) => s.machines);
  const backendUrl = useBackend((s) => s.url);
  const combinedContext = useMultiRootContext(ws.folder, ws.folders);

  const leaves = useMemo(
    () => (ws.type === "board" ? [] : collectLeaves(layout.root)),
    [ws.type, layout.root],
  );

  if (ws.type === "board") {
    return (
      <div
        className={`absolute inset-0 ${isActiveWs ? "" : "invisible pointer-events-none"}`}
        aria-hidden={!isActiveWs}
      >
        <BoardView workspaceId={wsId} mode="saved" />
      </div>
    );
  }

  const fsId = leaves.some((l) => l.session.sessionId === fullscreenSessionId)
    ? fullscreenSessionId
    : undefined;

  return (
    <DndContext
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
              const ptyId = ptyIdFor(session);
              const isAgentSession = session.kind === "agent";
              const isRemoteAgentSession = isAgentSession && !!ws.remoteHost;
              const remoteStatus = isRemoteAgentSession ? remoteStatusFilePath(ptyId) : undefined;
              // Only meaningful for a remote launch — the remote host's
              // installed hook needs both to POST status events directly to
              // the backend (see agents.ts's buildCommand, status_hooks.rs's
              // hook_command_remote). Computed here (render time), before the
              // PTY exists, since the launch script embeds them.
              const cmd = resolveSessionCommand(
                { ...ws, combinedContext },
                session,
                remoteStatus,
                isRemoteAgentSession
                  ? { sessionId: derivePtyBackendSessionId(ptyId), url: backendUrl }
                  : undefined,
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
                  onShellReady={() => {
                    markShellReady(wsId, session.sessionId);
                    if (ws.accountId) markSessionAccount(wsId, session.sessionId, ws.accountId);
                  }}
                  onFirstSubmit={(() => {
                    // Every agent-kind session carries a claudeSessionId (see makeSession),
                    // so marksClaude is also true for a Pi pane here — harmless, since
                    // buildSessionArgs never emits --session-id/--resume for an agent with
                    // supportsSessionResume: false, leaving claudeSessionStarted dead state.
                    const marksClaude = shouldMarkClaudeSessionStarted(session);
                    const marksAgent =
                      !!AGENTS[ws.agentId]?.capabilities.discoverSessionFlag &&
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
        )}
      </div>
    </DndContext>
  );
});
