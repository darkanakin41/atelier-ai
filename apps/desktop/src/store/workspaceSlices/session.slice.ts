import type { StoreApi } from "zustand";
import { AGENTS, resolveLaunchOptions, type AgentId, type LaunchOptions } from "@/lib/agents";
import { resolveInheritedLaunchDefaults } from "@/lib/resolveInheritedConfig";
import { useSettings } from "../settings";
import { useProjects } from "../projects";
import { useClosedPanes, type ClosedPane } from "../closedPanes";
import { reduceStatus, addBackgroundSource, removeBackgroundSource, type BackgroundSource } from "@/lib/sessionStatus";
import { TRIGGERS } from "@/lib/notifications";
import { ptyIdFor, type Session, type SplitDirection, type WorkspaceLayout, type PaneNode } from "@/lib/workspaceTypes";
import { teardownPtySession } from "@/lib/ptySessionTeardown";
import { collectLeaves, makeLeaf, splitLeaf, removeLeaf, replaceSession, findLeaf, appendRootSplit, placeOf, restoreLeaf } from "@/lib/paneTree";
import { clearBlueprintFinished, rehydrate, toBlueprint } from "@/lib/sessionRestore";
import { isChatSession } from "@/lib/chat";
import { sessionAgentId } from "@/lib/sessionAgent";
import { sessionLabel } from "@/lib/sessionLabel";
import type { State } from "./state";
import {
  persistCache,
  persistSessions,
  schedulePersist,
  sessionCountOf,
  trackTerminalFocus,
  clearScrollback,
  scrollbackIdOf,
  TERMINAL_PANE_KINDS,
} from "./state";

function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
  agentId?: AgentId,
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    // A chat works only once it has a message; a terminal shows its agent starting.
    status: kind === "file" || launchOptions?.chat ? "idle" : "working",
    launchOptions,
    agentId: kind === "agent" ? agentId : undefined,
    initialPrompt,
    claudeSessionId: kind === "agent" ? crypto.randomUUID() : undefined,
    scrollbackId: crypto.randomUUID(),
  };
}

function splitOrSeed(
  layout: WorkspaceLayout,
  targetSessionId: string,
  direction: SplitDirection,
  session: Session,
): PaneNode {
  return layout.root ? splitLeaf(layout.root, targetSessionId, direction, session) : makeLeaf(session);
}

// Script, log and file panes are left out: the first two would run their command
// again, and a file pane opens again from the file itself.
function closedPaneOf(state: State, workspaceId: string, sessionId: string): ClosedPane | undefined {
  const root = state.layouts[workspaceId]?.root;
  const workspace = state.workspaces.find((w) => w.id === workspaceId);
  const leaves = collectLeaves(root ?? null);
  const index = leaves.findIndex((l) => l.session.sessionId === sessionId);
  const place = root ? placeOf(root, sessionId) : undefined;
  if (!workspace || !place) return undefined;
  const leaf = leaves[index];
  const { kind } = leaf.session;
  if (kind !== "agent" && kind !== "terminal") return undefined;
  return {
    id: sessionId,
    workspaceId,
    label: sessionLabel(leaf.session, index),
    agentId: kind === "agent" ? sessionAgentId(leaf.session, workspace.agentId) : undefined,
    closedAt: Date.now(),
    blueprint: toBlueprint({ root: leaf, activeSessionId: sessionId }),
    place,
  };
}

// Shared by clearSessionsUnread/restoreSessionsUnread below — same
// walk/copy-on-write shape, only the target `unread` value differs.
function setSessionsUnread(
  layouts: Record<string, WorkspaceLayout>,
  pairs: { workspaceId: string; sessionId: string }[],
  unread: boolean,
): Record<string, WorkspaceLayout> {
  let next = layouts;
  for (const { workspaceId, sessionId } of pairs) {
    const layout = next[workspaceId];
    if (!layout || !layout.root) continue;
    const root = replaceSession(layout.root, sessionId, (sess) => (Boolean(sess.unread) === unread ? sess : { ...sess, unread }));
    if (root === layout.root) continue;
    if (next === layouts) next = { ...layouts };
    next[workspaceId] = { ...layout, root };
  }
  return next;
}

function hasTurn(session: Session): boolean {
  return Boolean(session.turnStarted || session.initialPrompt);
}

function toggleSessionField<F extends "flagged" | "muted" | "handoffNote">(
  get: StoreApi<State>["getState"],
  set: StoreApi<State>["setState"],
  workspaceId: string,
  sessionId: string,
  field: F,
  value: Session[F],
  normalize: (value: Session[F]) => Session[F],
) {
  // flagged/muted/handoffNote are part of the restore blueprint — persist immediately.
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout || !layout.root) return s;
    const next = normalize(value);
    const existing = findLeaf(layout.root, sessionId)?.session;
    if (!existing || existing[field] === next) return s;
    const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, [field]: next }));
    nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
    return { layouts: nextLayouts };
  });
  if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
}

// For what is part of the restore blueprint: persists immediately, same as
// flagSession. No-op (and no persist) if the patch returns the same session or the
// session isn't found — replaceSession returns the same root reference.
function patchSession(
  get: StoreApi<State>["getState"],
  set: StoreApi<State>["setState"],
  workspaceId: string,
  sessionId: string,
  patch: (session: Session) => Session,
) {
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout || !layout.root) return s;
    const root = replaceSession(layout.root, sessionId, patch);
    if (root === layout.root) return s;
    nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
    return { layouts: nextLayouts };
  });
  if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
}

function markSessionFlagOnce(
  get: StoreApi<State>["getState"],
  set: StoreApi<State>["setState"],
  workspaceId: string,
  sessionId: string,
  field: "claudeSessionStarted" | "agentSessionStarted",
) {
  patchSession(get, set, workspaceId, sessionId, (sess) => (sess[field] ? sess : { ...sess, [field]: true }));
}

// Shared by addSessionOfKind and splitPane: both create a session, resolve its
// launch options from the workspace's defaults, and splice it into the layout —
// they differ only in which pane they split off (resolveAnchor) and the direction.
// Without an explicit agent, a split agent pane runs the agent of the pane it splits.
function spawnSession(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
  workspaceId: string,
  resolveAnchor: (layout: WorkspaceLayout) => string,
  direction: SplitDirection,
  kind: Session["kind"],
  override?: LaunchOptions,
  initialPrompt?: string,
  agentId?: AgentId,
) {
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  let nextWorkspaces: State["workspaces"] | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout) return s;
    const ws = s.workspaces.find((w) => w.id === workspaceId);
    const anchor = findLeaf(layout.root, resolveAnchor(layout))?.session;
    const project = ws ? useProjects.getState().projects.find((p) => p.id === ws.projectId) : undefined;
    const effectiveDefaults = resolveInheritedLaunchDefaults(
      useSettings.getState().defaultLaunchOptions,
      project?.launchDefaults,
      ws?.launchDefaults,
    );
    const sessionAgent = agentId ?? anchor?.agentId ?? ws?.agentId;
    const launchOptions = kind === "agent" ? resolveLaunchOptions(effectiveDefaults, override) : undefined;
    const canChat =
      useSettings.getState().chatSessions && !!sessionAgent && !!AGENTS[sessionAgent]?.capabilities.supportsChat;
    if (launchOptions && !canChat) launchOptions.chat = undefined;
    const session = makeSession(kind, launchOptions, initialPrompt, sessionAgent);
    const root: PaneNode = splitOrSeed(layout, resolveAnchor(layout), direction, session);
    nextWorkspaces = s.workspaces.map((w) =>
      w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
    );
    nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
    const lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, session);
    return { workspaces: nextWorkspaces, layouts: nextLayouts, lastFocusedTerminalPane };
  });
  if (nextWorkspaces) void persistCache(nextWorkspaces);
  if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
}

function addSessionOfKind(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
  workspaceId: string,
  kind: Session["kind"],
  override?: LaunchOptions,
  initialPrompt?: string,
  agentId?: AgentId,
) {
  // addSessionOfKind is only ever called with "agent" (addSession) or
  // "terminal" (addTerminalSession) — both split horizontally. A horizontal
  // split leaves every existing pane's row count untouched, so rows (what
  // the Claude Code TUI runs out of first) don't shrink as panes accumulate.
  // See #235.
  const direction: SplitDirection = "horizontal";
  // A new session opens the workspace's default agent, not the focused pane's.
  const sessionAgent = agentId ?? get().workspaces.find((w) => w.id === workspaceId)?.agentId;
  spawnSession(set, get, workspaceId, (layout) => layout.activeSessionId, direction, kind, override, initialPrompt, sessionAgent);
}

export function createSessionSlice(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
): Pick<
  State,
  | "layouts"
  | "restorable"
  | "lastFocusedTerminalPane"
  | "addSession"
  | "addTerminalSession"
  | "runScript"
  | "openFile"
  | "splitPane"
  | "closeSession"
  | "reopenSession"
  | "focusSession"
  | "applySessionEvent"
  | "clearSessionUnread"
  | "clearSessionsUnread"
  | "restoreSessionsUnread"
  | "updateLiveCwd"
  | "markShellReady"
  | "setSessionBackgroundActivity"
  | "clearFinished"
  | "setSessionScheduled"
  | "setSessionAttention"
  | "renameSession"
  | "applyDerivedTitle"
  | "resetSession"
  | "relaunchSession"
  | "keepLaunchOption"
  | "flagSession"
  | "muteSession"
  | "setHandoffNote"
  | "markClaudeSessionStarted"
  | "adoptConversation"
  | "markAgentSessionStarted"
> {
  return {
    layouts: {},
    restorable: {},
    lastFocusedTerminalPane: {},

    addSession: (workspaceId, override, initialPrompt, agentId) =>
      addSessionOfKind(set, get, workspaceId, "agent", override, initialPrompt, agentId),

    addTerminalSession: (workspaceId) => addSessionOfKind(set, get, workspaceId, "terminal"),

    runScript: (workspaceId, spec) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      let nextWorkspaces: State["workspaces"] | undefined;
      let focusedExisting = false;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout) return s;
        const existing = collectLeaves(layout.root).find(
          (l) => l.session.kind === "script" && l.session.status !== "exited" && l.session.name === spec.name,
        );
        if (existing) {
          focusedExisting = true;
          return {
            layouts: { ...s.layouts, [workspaceId]: { ...layout, activeSessionId: existing.session.sessionId } },
            lastFocusedTerminalPane: trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, existing.session),
          };
        }
        const session: Session = {
          ...makeSession("script"),
          name: spec.name,
          scriptCommand: spec.command,
          scriptArgs: spec.args,
          scriptCwd: spec.cwd,
          scriptInvocation: spec.invocation,
          scriptFolder: spec.folder,
        };
        const root = appendRootSplit(layout.root, "vertical", session, 0.3);
        nextWorkspaces = s.workspaces.map((w) =>
          w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
        );
        nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
        const lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, session);
        return { workspaces: nextWorkspaces, layouts: nextLayouts, lastFocusedTerminalPane };
      });
      if (nextWorkspaces) void persistCache(nextWorkspaces);
      if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
      else if (focusedExisting) schedulePersist(get);
    },

    openFile: (workspaceId, file) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      let nextWorkspaces: State["workspaces"] | undefined;
      let focusedExisting = false;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout) return s;
        const existing = collectLeaves(layout.root).find((l) => l.session.kind === "file");
        if (existing) {
          focusedExisting = true;
          // File panes aren't terminal panes, so the last-focused-terminal-pane
          // tracker is intentionally left untouched here (trackTerminalFocus
          // would no-op on the "file" kind anyway).
          const root = replaceSession(layout.root!, existing.session.sessionId, (sess) => ({
            ...sess,
            name: file.name,
            filePath: file.path,
          }));
          return {
            layouts: { ...s.layouts, [workspaceId]: { root, activeSessionId: existing.session.sessionId } },
          };
        }
        const session: Session = { ...makeSession("file"), name: file.name, filePath: file.path };
        const root = appendRootSplit(layout.root, "horizontal", session, 0.35);
        nextWorkspaces = s.workspaces.map((w) =>
          w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
        );
        nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
        return { workspaces: nextWorkspaces, layouts: nextLayouts };
      });
      if (nextWorkspaces) void persistCache(nextWorkspaces);
      if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
      else if (focusedExisting) schedulePersist(get);
    },

    splitPane: (workspaceId, sessionId, direction, kind, override) => {
      spawnSession(set, get, workspaceId, () => sessionId, direction, kind, override);
    },

    closeSession: (workspaceId, sessionId) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      let nextWorkspaces: State["workspaces"] | undefined;
      const scrollbackId = scrollbackIdOf(get().layouts, workspaceId, sessionId);
      const closed = closedPaneOf(get(), workspaceId, sessionId);
      // The pane for this session may not be mounted (App.tsx only
      // mounts the pane trees of recent workspaces), so usePtySession's unmount-cleanup teardown may never run.
      // Tear down here too, at the point the session actually leaves the
      // layout. See ptySessionTeardown.ts's note on why this is safe to call
      // alongside a still-mounted pane's own cleanup. See #455.
      const closingSession = findLeaf(get().layouts[workspaceId]?.root ?? null, sessionId)?.session;
      if (closingSession) teardownPtySession(ptyIdFor(closingSession));
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const closedSession = findLeaf(layout.root, sessionId)?.session;
        const root = removeLeaf(layout.root, sessionId);
        const remaining = collectLeaves(root);
        const activeSessionId =
          layout.activeSessionId === sessionId
            ? remaining.length
              ? remaining[remaining.length - 1].session.sessionId
              : ""
            : layout.activeSessionId;
        nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId } };
        nextWorkspaces = s.workspaces.map((w) =>
          w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
        );
        let lastFocusedTerminalPane = s.lastFocusedTerminalPane;
        if (closedSession && lastFocusedTerminalPane[workspaceId] === ptyIdFor(closedSession)) {
          // The closed pane was the tracked one — fall back to another live
          // terminal-kind pane in the same workspace (preferring the leaf the
          // layout just re-activated), or clear the entry so nothing dangles.
          const fallback =
            remaining.find((l) => l.session.sessionId === activeSessionId && TERMINAL_PANE_KINDS.has(l.session.kind)) ??
            remaining.find((l) => TERMINAL_PANE_KINDS.has(l.session.kind));
          const { [workspaceId]: _cleared, ...rest } = lastFocusedTerminalPane;
          lastFocusedTerminalPane = fallback ? { ...rest, [workspaceId]: ptyIdFor(fallback.session) } : rest;
        }
        return { layouts: nextLayouts, workspaces: nextWorkspaces, lastFocusedTerminalPane };
      });
      if (nextLayouts) {
        void persistSessions(nextLayouts, get().restorable);
        if (closed) useClosedPanes.getState().add(closed);
        else clearScrollback(scrollbackId);
      }
      if (nextWorkspaces) void persistCache(nextWorkspaces);
    },

    reopenSession: (closed, conversation) => {
      const { workspaceId } = closed;
      const layout = get().layouts[workspaceId];
      const [restored] = collectLeaves(rehydrate(closed.blueprint).root);
      if (!layout || !restored) return undefined;
      const session: Session = {
        ...restored.session,
        agentId: closed.agentId,
        claudeSessionStarted: undefined,
        agentSessionStarted: undefined,
        ...conversation,
      };
      const root =
        restoreLeaf(layout.root, closed.place, session) ??
        splitOrSeed(layout, layout.activeSessionId, "horizontal", session);
      set((s) => ({
        layouts: { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } },
        workspaces: s.workspaces.map((w) => (w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w)),
      }));
      get().jumpToSession(workspaceId, session.sessionId);
      return session.sessionId;
    },

    focusSession: (workspaceId, sessionId) => {
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout) return s;
        const leaf = findLeaf(layout.root, sessionId);
        const lastFocusedTerminalPane = leaf
          ? trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, leaf.session)
          : s.lastFocusedTerminalPane;
        // The counterpart to applySessionEvent's per-pane unread gate above —
        // without this, a background pane's unread flag in an already-open
        // workspace had nothing to ever clear it (open() only clears on the
        // workspace's initial open, not on focusing a pane within it).
        const root = leaf?.session.unread
          ? replaceSession(layout.root!, sessionId, (sess) => ({ ...sess, unread: false }))
          : layout.root;
        return {
          layouts: { ...s.layouts, [workspaceId]: { ...layout, root, activeSessionId: sessionId } },
          lastFocusedTerminalPane,
        };
      });
      schedulePersist(get);
    },

    applySessionEvent: (workspaceId, sessionId, event, exitCode) => {
      let finishedChanged = false;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const existing = findLeaf(layout.root, sessionId)?.session;
        if (!existing) return s;
        // Same pane-level (not workspace-level) granularity as shouldNotify's own
        // suppression rule (lib/notifications.ts), and now the same windowFocused
        // term too (#405) — a transition on the focused pane while the OS window
        // itself is blurred must still light the dot/badge, matching shouldNotify
        // firing a system notification for exactly that case.
        const isFocusedSession = s.activeId === workspaceId && layout.activeSessionId === sessionId && s.windowFocused;
        // Before the first message, "done" means that the launch prompt is gone.
        const leavesLaunchPrompt = event === "done" && existing.status === "blocked" && !hasTurn(existing);
        const reduced = leavesLaunchPrompt ? "idle" : reduceStatus(existing.status, event, existing.kind);
        // A background shell outlives the turn that started it: the turn's
        // "done" waits until setSessionBackgroundActivity sees the shell exit.
        const holdsDone = reduced === "done" && Boolean(existing.backgroundActivity?.includes("shell"));
        const nextStatus = holdsDone ? "working" : reduced;
        const doneHeldByShell = holdsDone || (event === "focused" && existing.doneHeldByShell) || undefined;
        // Gated on an actual status change (not just the resulting status) —
        // otherwise a repeated same-status trigger (e.g. a second Claude Code
        // permission prompt while already "blocked") would re-light `unread`
        // with no corresponding transition for diffTransitions/the bell to see,
        // reopening the very dot/badge divergence this store exists to close.
        const isTransition = nextStatus !== existing.status;
        // Mute is a full-silence gate (see Workspace.muted below) — the watcher
        // never logs a bell event for a muted workspace/session, so this must
        // never light the dot for one either, or the two surfaces diverge again.
        const isMuted = Boolean(s.workspaces.find((w) => w.id === workspaceId)?.muted) || Boolean(existing.muted);
        const unread =
          isTransition && !isMuted && !isFocusedSession && (TRIGGERS as string[]).includes(nextStatus)
            ? true
            : existing.unread;
        // A real PTY exit (globalExitListener / WorkspacePaneLayer, not just a
        // status-file "exited" line — see statusEventCorrelation.ts's note on
        // why the file-driven path alone can't be relied on) is the point past
        // which no further workflow_done/subagent_done for this session will
        // ever arrive to clear a still-latched source — same treatment
        // resetSession already gives backgroundActivity below.
        const backgroundActivity = event === "exited" ? undefined : existing.backgroundActivity;
        const scheduled = event === "exited" ? undefined : existing.scheduled;
        // The blocked prompt is only meaningful while still blocked — a resolved
        // prompt must not leave its card behind.
        const attention = nextStatus === "blocked" ? existing.attention : undefined;
        // A status-file "exited" line carries no code — keep one a real PTY
        // exit already recorded rather than erasing it.
        const nextExitCode = nextStatus !== "exited" ? undefined : (exitCode ?? existing.exitCode);
        // Before its first turn, an agent that starts or resumes can already report
        // "started" and "done", read from the replayed screen: neither may drop the
        // entry kept from before the restart, nor add one.
        // Enter can also answer a prompt of the launch itself, such as folder trust.
        const answersLaunchPrompt = existing.status === "blocked" && !hasTurn(existing);
        const submits = event === "submitted" && nextStatus === "working" && !answersLaunchPrompt;
        const turnStarted = existing.turnStarted || (existing.kind === "agent" && submits) || undefined;
        const startsTurn = submits || (event === "started" && hasTurn(existing));
        const finishes = isTransition && nextStatus === "done" && hasTurn(existing);
        const finishedAt = finishes ? Date.now() : startsTurn ? undefined : existing.finishedAt;
        finishedChanged = finishedAt !== existing.finishedAt;
        if (
          nextStatus === existing.status &&
          unread === existing.unread &&
          backgroundActivity === existing.backgroundActivity &&
          scheduled === existing.scheduled &&
          doneHeldByShell === existing.doneHeldByShell &&
          turnStarted === existing.turnStarted &&
          !finishedChanged &&
          nextExitCode === existing.exitCode &&
          attention === existing.attention
        ) {
          return s;
        }
        const root = replaceSession(layout.root, sessionId, (sess) => ({
          ...sess,
          status: nextStatus,
          unread,
          backgroundActivity,
          scheduled,
          doneHeldByShell,
          attention,
          exitCode: nextExitCode,
          turnStarted,
          finishedAt,
        }));
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
      if (finishedChanged) void persistSessions(get().layouts, get().restorable);
    },

    // Lets the notification bell (a projection of this same unread state, see
    // useNotifications) reconcile the sidebar dot when one or more events are
    // marked read — same runtime-only, not-persisted field as applySessionEvent
    // above. Batched into one set() (mirrors open()'s per-workspace loop above)
    // so markAllRead doesn't rebuild the tree once per event.
    clearSessionsUnread: (pairs) => {
      set((s) => {
        const layouts = setSessionsUnread(s.layouts, pairs, false);
        return layouts === s.layouts ? s : { layouts };
      });
    },

    clearSessionUnread: (workspaceId, sessionId) => {
      get().clearSessionsUnread([{ workspaceId, sessionId }]);
    },

    // The undo counterpart to clearSessionsUnread — lets restoring a cleared
    // notification log also re-light the sidebar dot for the sessions its
    // still-unread events pointed at, instead of coming back looking read.
    restoreSessionsUnread: (pairs) => {
      set((s) => {
        const layouts = setSessionsUnread(s.layouts, pairs, true);
        return layouts === s.layouts ? s : { layouts };
      });
    },

    updateLiveCwd: (workspaceId, sessionId, cwd) => {
      // Runtime-only, like applySessionEvent — not persisted to the restore blueprint.
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = replaceSession(layout.root, sessionId, (sess) =>
          sess.liveCwd === cwd ? sess : { ...sess, liveCwd: cwd },
        );
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
    },

    markShellReady: (workspaceId, sessionId) => {
      // Runtime-only, like updateLiveCwd — not persisted to the restore blueprint.
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = replaceSession(layout.root, sessionId, (sess) =>
          sess.shellReady ? sess : { ...sess, shellReady: true },
        );
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
    },

    setSessionBackgroundActivity: (workspaceId, sessionId, source: BackgroundSource, present) => {
      // Runtime-only, like updateLiveCwd/markShellReady — not persisted to the
      // restore blueprint, except when it clears finishedAt.
      // addBackgroundSource/removeBackgroundSource return the same array reference
      // on a no-op, so replaceSession's identity check below skips a re-render
      // when a detector reports no change.
      const before = get().layouts[workspaceId]?.root;
      const heldDone = before ? findLeaf(before, sessionId)?.session.doneHeldByShell : undefined;
      let finishedCleared = false;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = replaceSession(layout.root, sessionId, (sess) => {
          const current = sess.backgroundActivity ?? [];
          const next = present ? addBackgroundSource(current, source) : removeBackgroundSource(current, source);
          if (next === current) return sess;
          // The detector sees a shell a few seconds after it starts, so the
          // turn that started it may already have reported done.
          const resumes = source === "shell" && present && (sess.status === "done" || sess.status === "idle");
          if (!resumes) return { ...sess, backgroundActivity: next };
          const finishedAt = hasTurn(sess) ? undefined : sess.finishedAt;
          finishedCleared = finishedAt !== sess.finishedAt;
          return { ...sess, backgroundActivity: next, status: "working" as const, doneHeldByShell: true, finishedAt };
        });
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
      if (finishedCleared) void persistSessions(get().layouts, get().restorable);
      if (source === "shell" && !present && heldDone) get().applySessionEvent(workspaceId, sessionId, "done");
    },

    setSessionScheduled: (workspaceId, sessionId, scheduled) => {
      // Runtime-only, like setSessionBackgroundActivity — not persisted to the
      // restore blueprint (a restart has no live schedule to report yet).
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = replaceSession(layout.root, sessionId, (sess) => {
          const next = scheduled || undefined;
          return sess.scheduled === next ? sess : { ...sess, scheduled: next };
        });
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
    },

    setSessionAttention: (workspaceId, sessionId, attention) => {
      // Runtime-only, like setSessionScheduled — the prompt is live screen
      // state, not something a restore blueprint can replay.
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const root = replaceSession(layout.root, sessionId, (sess) => {
          const prev = sess.attention;
          const unchanged =
            prev === attention ||
            (!!prev &&
              !!attention &&
              prev.id === attention.id &&
              prev.complete === attention.complete &&
              prev.stale === attention.stale &&
              prev.summary === attention.summary &&
              prev.tool === attention.tool &&
              prev.command === attention.command &&
              prev.detail === attention.detail &&
              prev.options.length === attention.options.length &&
              prev.options.every((option, index) => option === attention.options[index]));
          return unchanged ? sess : { ...sess, attention };
        });
        if (root === layout.root) return s;
        return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
      });
    },

    renameSession: (workspaceId, sessionId, name) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const nextName = name || undefined;
        const existing = findLeaf(layout.root, sessionId)?.session;
        if (!existing || existing.name === nextName) return s;
        const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, name: nextName }));
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
        return { layouts: nextLayouts };
      });
      if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
    },

    applyDerivedTitle: (workspaceId, sessionId, title) => {
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const existing = findLeaf(layout.root, sessionId)?.session;
        if (!existing || existing.name) return s;
        const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, name: title }));
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
        return { layouts: nextLayouts };
      });
      if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
    },

    resetSession: (workspaceId, sessionId) => {
      // epoch/status/unread are runtime-only; intentionally NOT persisted to the
      // restore blueprint. claudeSessionId/claudeSessionStarted/agentSessionStarted
      // ARE persisted — a reset means the next launch starts a genuinely new
      // conversation, for any agent.
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      const oldScrollbackId = scrollbackIdOf(get().layouts, workspaceId, sessionId);
      // The pre-reset pty is gone the moment the epoch bumps below, whether or
      // not this pane happens to be mounted right now (its workspace can be
      // backgrounded) — tear it down here rather than relying on a mounted
      // pane's own effect remount to do it. See #455.
      const preResetSession = findLeaf(get().layouts[workspaceId]?.root ?? null, sessionId)?.session;
      if (preResetSession) teardownPtySession(ptyIdFor(preResetSession));
      set((s) => {
        const layout = s.layouts[workspaceId];
        if (!layout || !layout.root) return s;
        const before = findLeaf(layout.root, sessionId)?.session;
        const root = replaceSession(layout.root, sessionId, (sess) => ({
          ...sess,
          epoch: (sess.epoch ?? 0) + 1,
          status: isChatSession(sess) ? ("idle" as const) : ("working" as const),
          unread: false,
          // The pre-reset pty (and anything tracked under it, e.g. background-
          // shell detection) is gone — a stale "shell" source must not survive
          // onto the fresh epoch's session. Same for a stale scheduled-wakeup
          // flag: the fresh epoch's session is a brand-new conversation with no
          // loop armed yet.
          backgroundActivity: undefined,
          scheduled: undefined,
          doneHeldByShell: undefined,
          turnStarted: undefined,
          finishedAt: undefined,
          exitCode: undefined,
          attention: undefined,
          // The fresh epoch's pty hasn't sent its own OSC 777 ready marker yet —
          // without this, a reset pane would keep the pre-reset shellReady:true
          // and never show the starting indicator for the new process.
          shellReady: false,
          claudeSessionId: sess.kind === "agent" ? crypto.randomUUID() : sess.claudeSessionId,
          claudeSessionStarted: undefined,
          agentSessionStarted: undefined,
          scrollbackId: crypto.randomUUID(),
        }));
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
        // A reset bumps epoch, which changes the session's pty id (see ptyIdFor) — if this
        // session was the tracked last-focused terminal pane, refresh the tracker so it
        // doesn't keep pointing at the now-dead pre-reset pty.
        const after = root ? findLeaf(root, sessionId)?.session : undefined;
        const lastFocusedTerminalPane =
          before && after && s.lastFocusedTerminalPane[workspaceId] === ptyIdFor(before)
            ? { ...s.lastFocusedTerminalPane, [workspaceId]: ptyIdFor(after) }
            : s.lastFocusedTerminalPane;
        return { layouts: nextLayouts, lastFocusedTerminalPane };
      });
      if (nextLayouts) {
        void persistSessions(nextLayouts, get().restorable);
        clearScrollback(oldScrollbackId);
      }
    },

    keepLaunchOption: (workspaceId, sessionId, option) =>
      patchSession(get, set, workspaceId, sessionId, (sess) => ({ ...sess, launchOptions: { ...sess.launchOptions, ...option } })),

    adoptConversation: (workspaceId, sessionId, claudeSessionId) =>
      patchSession(get, set, workspaceId, sessionId, (sess) => ({ ...sess, claudeSessionId, claudeSessionStarted: true })),

    relaunchSession: (workspaceId, sessionId, chat) => {
      // Ends what watched the old process. The caller has ended the process itself.
      const old = findLeaf(get().layouts[workspaceId]?.root ?? null, sessionId)?.session;
      if (old) teardownPtySession(ptyIdFor(old));
      let nextLayouts: Record<string, WorkspaceLayout> | undefined;
      set((s) => {
        const layout = s.layouts[workspaceId];
        const before = findLeaf(layout?.root ?? null, sessionId)?.session;
        if (!layout?.root || !before) return s;
        const after: Session = {
          ...before,
          epoch: (before.epoch ?? 0) + 1,
          status: chat ? "idle" : "working",
          exitCode: undefined,
          turnStarted: undefined,
          finishedAt: undefined,
          backgroundActivity: undefined,
          scheduled: undefined,
          doneHeldByShell: undefined,
          attention: undefined,
          shellReady: false,
          launchOptions: { ...before.launchOptions, chat: chat || undefined },
        };
        nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root: replaceSession(layout.root, sessionId, () => after) } };
        const wasLastFocused = s.lastFocusedTerminalPane[workspaceId] === ptyIdFor(before);
        const lastFocusedTerminalPane = wasLastFocused
          ? { ...s.lastFocusedTerminalPane, [workspaceId]: ptyIdFor(after) }
          : s.lastFocusedTerminalPane;
        return { layouts: nextLayouts, lastFocusedTerminalPane };
      });
      if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
    },

    flagSession: (workspaceId, sessionId, flagged) =>
      toggleSessionField(get, set, workspaceId, sessionId, "flagged", flagged, (v) => v || undefined),

    muteSession: (workspaceId, sessionId, muted) =>
      toggleSessionField(get, set, workspaceId, sessionId, "muted", muted, (v) => v || undefined),

    setHandoffNote: (workspaceId, sessionId, note) =>
      toggleSessionField(get, set, workspaceId, sessionId, "handoffNote", note, (v) => v?.trim() || undefined),

    clearFinished: (panes) => {
      set((s) => {
        const layouts = { ...s.layouts };
        const restorable = { ...s.restorable };
        for (const { workspaceId, scrollbackId } of panes) {
          const blueprint = restorable[workspaceId];
          if (blueprint?.root) {
            restorable[workspaceId] = { ...blueprint, root: clearBlueprintFinished(blueprint.root, scrollbackId) };
          }
          const layout = layouts[workspaceId];
          const leaf = collectLeaves(layout?.root ?? null).find((l) => l.session.scrollbackId === scrollbackId);
          if (!layout?.root || !leaf) continue;
          const root = replaceSession(layout.root, leaf.session.sessionId, (sess) => ({ ...sess, finishedAt: undefined }));
          layouts[workspaceId] = { ...layout, root };
        }
        return { layouts, restorable };
      });
      void persistSessions(get().layouts, get().restorable);
    },

    markClaudeSessionStarted: (workspaceId, sessionId) =>
      markSessionFlagOnce(get, set, workspaceId, sessionId, "claudeSessionStarted"),

    markAgentSessionStarted: (workspaceId, sessionId) =>
      markSessionFlagOnce(get, set, workspaceId, sessionId, "agentSessionStarted"),
  };
}
