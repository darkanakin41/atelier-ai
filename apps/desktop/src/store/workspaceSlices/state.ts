import type { StoreApi } from "zustand";
import { LazyStore } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { setPersisted } from "@/lib/lazyStorePersist";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import { useProjects } from "../projects";
import { projectLabel } from "@/lib/workspaceGroups";
import type { BackgroundSource, SessionEvent } from "@/lib/sessionStatus";
import { toBlueprint, type RestorableLayout } from "@/lib/sessionRestore";
import { ptyIdFor, type Session, type SplitDirection, type WorkspaceLayout, type PaneNode, type DropZone, type PaneCommandSpec } from "@/lib/workspaceTypes";
import { collectLeaves, pruneKind, findLeaf } from "@/lib/paneTree";

export type StepResizeFn = (workspaceId: string, sessionId: string, axis: SplitDirection, direction: 1 | -1) => void;

// Session kinds that own a live PTY a user can type into — the candidates for
// "last-focused terminal pane" routing (grab-mode Attach, #205). "preview"
// and "file" have no PTY at all; "log" has one but is read-only (no input is
// ever forwarded to it, see workspaceTypes.ts's Session.logCommand), so it's
// excluded too even though it's process-backed.
export const TERMINAL_PANE_KINDS = new Set<Session["kind"]>(["agent", "terminal", "script"]);

// Records `session`'s pty id (see ptyIdFor — sessionId alone isn't the PTY
// transport's key once a session has been reset at least once) as the
// last-focused terminal pane for `workspaceId`, but only when it's a
// terminal-kind session — a focus/create/split of a preview/file/log pane
// leaves the previous tracked terminal pane in place.
export function trackTerminalFocus(
  lastFocused: Record<string, string>,
  workspaceId: string,
  session: Pick<Session, "kind" | "sessionId" | "epoch">,
): Record<string, string> {
  if (!TERMINAL_PANE_KINDS.has(session.kind)) return lastFocused;
  const ptyId = ptyIdFor(session);
  if (lastFocused[workspaceId] === ptyId) return lastFocused;
  return { ...lastFocused, [workspaceId]: ptyId };
}

export type { Session, SplitDirection, WorkspaceLayout, DropZone };

export type Workspace = {
  id: string;
  type: "workbench";
  name: string;
  folder: string;
  // Additional local root folders for a multi-root workspace (v1: monorepo/
  // microservice sessions spanning several folders). Local-only, like env —
  // not synced to the backend. `folder` remains the primary/launch folder:
  // OSC live-cwd tracking, ticket-file writes, and PTY cwd all still key off
  // it unchanged. Multi-root context synthesis (see lib/multiRootContext.ts)
  // only activates when `folders` is present with length > 1. Deferred:
  // remote/SSH multi-root, OSC root-awareness, per-root Setup/Run commands —
  // see docs/architecture.md.
  folders?: string[];
  agentId: AgentId;
  remoteHost?: string;
  env?: Record<string, string>;
  // Shell commands for this workspace's "Setup" / "Run" buttons. Local-only,
  // like env — not synced to the backend.
  setup?: string;
  run?: string;
  // True once this workspace's config (env/setup/run) has been read or
  // written through updateConfig — gates the one-time `.atelier/config.json`
  // legacy-file migration so it doesn't re-run (and resurrect stale values)
  // after a user intentionally clears setup/run.
  configMigrated?: boolean;
  launchDefaults?: LaunchOptions;
  createdAt: number;
  lastOpenedAt?: number;
  sessionCount: number;
  // Local-only, like env/lastOpenedAt — pinned workspaces sort to the top of
  // the sidebar regardless of recency or status.
  pinned?: boolean;
  // Local-only, like pinned — fully silences this workspace's notifications
  // (no Notification Center log entry, no unread-badge contribution, no
  // toast/system/sound). Not synced to the backend.
  muted?: boolean;
  // The Project (see store/projects.ts) this workspace belongs to — mandatory,
  // set at creation time. Drives sidebar grouping; a workspace's own
  // folder/agentId/remoteHost are copied from the project at creation and
  // stay independent afterward (a project's folders/defaultAgent are just
  // creation-time defaults, not a live reference).
  projectId: string;
  // The managed Claude account (see store/claudeAccounts.ts) to swap in
  // before launching a session in this workspace. Local-only, like env —
  // not synced to the backend. Undefined = use whatever identity is
  // currently live on the host, unchanged.
  accountId?: string;
};

// Legacy persisted workspaces predate the `type` field; treat them as workbenches.
export function migrateWorkspace(raw: Workspace): Workspace {
  return { ...raw, type: raw.type ?? "workbench" };
}

// Whether `folder` (on `host`) already belongs to `project` — folder
// membership is the identity a project is matched on, not its (mutable,
// duplicable) name. Shared by findOrCreateProjectByFolder and the legacy
// migration below.
function ownsFolder(project: { host?: string; folders: string[] }, folder: string, host: string | undefined): boolean {
  return project.host === host && project.folders.includes(folder);
}

// Finds the existing project that already has `folder` (on `remoteHost`)
// among its folders, or creates one (seeded with `folder` and
// `agentId`/`remoteHost` as its defaults, named after `folder`'s derived
// label) if none owns it yet. Shared by the legacy-workspace migration below
// and by recreating a ghost workspace whose history snapshot predates
// projects.
export async function findOrCreateProjectByFolder(
  folder: string,
  agentId: AgentId,
  remoteHost?: string,
): Promise<string> {
  const existing = useProjects.getState().projects.find((p) => ownsFolder(p, folder, remoteHost));
  if (existing) return existing.id;
  return useProjects.getState().create({
    name: projectLabel(folder),
    host: remoteHost,
    folders: [folder],
    defaultAgentId: agentId,
  });
}

// Legacy persisted workspaces predate `projectId` (previously an optional
// `groupOverride` string, falling back to a folder-name heuristic for
// sidebar grouping). Backfills one real Project per distinct folder (on its
// host) so existing grouping survives as real Projects rather than being
// lost — runs once per workspace: `projectId` is written back to disk by
// the caller, so this is a no-op on every subsequent load. Matches (and
// merges legacy workspaces into) an existing project by folder membership,
// not by name — two legacy workspaces sharing a folder land in the same
// project even if their derived labels differ, and two different folders
// never collapse into one project just because they derive the same label.
// The one exception is an explicit `groupOverride` — unlike a derived label,
// it's the user's own stated grouping intent, so workspaces sharing one are
// still merged across folders — but only against a project created earlier
// in this same migration batch, never against a pre-existing project purely
// by name (that would resurrect the exact name-collision bug this fixes).
export async function migrateToProjects(workspaces: Workspace[]): Promise<Workspace[]> {
  const legacy = workspaces.filter((w) => !w.projectId);
  if (legacy.length === 0) return workspaces;

  const createdByOverride = new Map<string, string>();
  const migratedById = new Map<string, Workspace>();
  for (const ws of legacy) {
    const raw = ws as Workspace & { groupOverride?: string };
    const overrideName = raw.groupOverride?.trim();
    const overrideKey = overrideName ? `${overrideName} ${ws.remoteHost ?? ""}` : undefined;

    const existing = useProjects.getState().projects.find((p) => ownsFolder(p, ws.folder, ws.remoteHost));
    let projectId = existing?.id ?? (overrideKey ? createdByOverride.get(overrideKey) : undefined);
    if (projectId) {
      if (!existing) await useProjects.getState().addFolder(projectId, ws.folder);
    } else {
      projectId = await useProjects.getState().create({
        name: overrideName || projectLabel(ws.folder),
        host: ws.remoteHost,
        folders: [ws.folder],
        defaultAgentId: ws.agentId,
      });
      if (overrideKey) createdByOverride.set(overrideKey, projectId);
    }
    const { groupOverride: _drop, ...rest } = raw;
    migratedById.set(ws.id, { ...rest, projectId });
  }

  return workspaces.map((w) => migratedById.get(w.id) ?? w);
}

export type WorkspaceSnapshot = {
  id: string;
  type: "workbench";
  name: string;
  folder: string;
  folders?: string[];
  agentId: AgentId;
  remoteHost?: string;
  // Absent on snapshots taken before projects existed — recreating a ghost
  // from one of those falls back to findOrCreateProjectByFolder.
  projectId?: string;
  lastOpenedAt: number;
};

export const STORE_FILE = "workspaces.json";
export const CACHE_KEY = "workspaces";
export const HISTORY_KEY = "workspace-history";
export const LAYOUTS_KEY = "workspace-layouts";
export const SAVED_KEY = "saved-sessions";
export const ACTIVE_KEY = "active-workspace";
export const HISTORY_LIMIT = 20;
export const LAYOUT_PERSIST_DEBOUNCE_MS = 800;

export const store = new LazyStore(STORE_FILE);

// Best-effort: a missing/already-cleared scrollback file isn't an error worth
// surfacing, and there's nothing the caller could do about an IPC failure here.
export function clearScrollback(scrollbackId: string | undefined) {
  if (!scrollbackId) return;
  void invoke("scrollback_clear", { id: scrollbackId }).catch(() => {});
}

// The scrollbackId of a pane, read before a state-mutating set() replaces or
// removes it — so its on-disk scrollback can be cleared afterward.
export function scrollbackIdOf(
  layouts: Record<string, WorkspaceLayout>,
  workspaceId: string,
  sessionId: string,
): string | undefined {
  return findLeaf(layouts[workspaceId]?.root ?? null, sessionId)?.session.scrollbackId;
}

export type State = {
  workspaces: Workspace[];
  history: WorkspaceSnapshot[];
  activeId?: string;
  // Bumped every time open() runs, even when it targets the workspace that's
  // already active — activeId itself doesn't change in that case, so this is
  // what lets a listener detect "a workspace was just opened" independent of
  // whether the id happened to change.
  openRequest: number;
  layouts: Record<string, WorkspaceLayout>;
  restorable: Record<string, RestorableLayout>;
  // The most recently focused terminal-kind (see TERMINAL_PANE_KINDS) session
  // per workspace — distinct from layouts[workspaceId].activeSessionId, which
  // tracks the active pane of ANY kind (including preview/file). Runtime-only,
  // not persisted: used to route grab-mode Attach feedback (#205) to the
  // agent/terminal session the user was actually working with.
  lastFocusedTerminalPane: Record<string, string>;
  // The pty id a "grab" Attach control is currently hovered over — lets the
  // matching pane flash a highlight so its identity as the attach target is
  // unambiguous (#328). Runtime-only, not persisted.
  attachHoverPtyId: string | null;
  setAttachHoverTarget: (ptyId: string | null) => void;
  // Whether the OS window currently has focus — mirrors useWindowFocusChanged
  // (Tauri's window focus event), tracked here (not just in a React ref) so
  // applySessionEvent's per-pane unread gate can consult the same value
  // useNotificationWatcher's shouldNotify call already does. Runtime-only,
  // not persisted. Defaults true: a workspace/session freshly loaded before
  // the first focus event fires shouldn't assume the window is unfocused.
  windowFocused: boolean;
  setWindowFocused: (focused: boolean) => void;
  loaded: boolean;
  previewDetections: Record<string, string>;
  // The active preview URL per workspace (#224) — replaces the old
  // pane-tree "preview" Session kind (no PTY, no layout leaf involved).
  // Switching WorkspacePanel's active tab to "preview" when this is opened
  // is handled by the caller directly writing the persisted tab (see
  // revealWorkspacePanelTab, #403) rather than via a counter here.
  previewUrls: Record<string, string>;
  // A bump counter the app shell watches to uncollapse the side panel — used
  // by callers that only need "make sure the panel is visible" without also
  // picking a specific tab (the workspace context menu's "Environment…"
  // item, #334). Callers that also need a specific tab visible (preview,
  // diff, files) instead call revealWorkspacePanelTab, which sets both the
  // collapsed flag and the tab directly — seeing why in that function's
  // comment (#403).
  panelRevealRequest: Record<string, number>;
  // A bump counter WorkspacePanel/WorkspaceConfigPanel watch to switch to the
  // tools tab and drop the config panel into edit mode — lets the workspace
  // context menu's "Environment…" item point at the one editing surface
  // instead of opening a second dialog (#334).
  envEditRequest: Record<string, number>;
  setDetectedPreviewUrl: (workspaceId: string, url: string) => void;
  openPreviewPane: (workspaceId: string, url?: string) => void;
  revealPanel: (workspaceId: string) => void;
  requestEnvEdit: (workspaceId: string) => void;

  load: () => Promise<void>;
  create: (input: { name: string; folder: string; folders?: string[]; agentId: AgentId; remoteHost?: string; projectId: string; env?: Record<string, string>; setup?: string; run?: string; launchDefaults?: LaunchOptions }) => Promise<string>;
  rename: (id: string, name: string) => Promise<void>;
  updateConfig: (workspaceId: string, config: { env?: Record<string, string>; setup?: string; run?: string }) => Promise<void>;
  updateLaunchDefaults: (workspaceId: string, launchDefaults: LaunchOptions) => Promise<void>;
  updateAgent: (workspaceId: string, agentId: AgentId) => Promise<void>;
  updateAccount: (workspaceId: string, accountId: string | undefined) => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  toggleMute: (id: string) => Promise<void>;
  setProject: (id: string, projectId: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  removeHistoryEntry: (id: string) => Promise<void>;
  clearHistory: () => Promise<void>;

  open: (id: string) => void;
  addSession: (workspaceId: string, override?: LaunchOptions) => void;
  addTerminalSession: (workspaceId: string) => void;
  runScript: (workspaceId: string, spec: PaneCommandSpec) => void;
  addLogSession: (workspaceId: string, spec: PaneCommandSpec) => void;
  openFile: (workspaceId: string, file: { name: string; path: string }) => void;
  splitPane: (
    workspaceId: string,
    sessionId: string,
    direction: SplitDirection,
    kind: Session["kind"],
    override?: LaunchOptions,
  ) => void;
  closeSession: (workspaceId: string, sessionId: string) => void;
  focusSession: (workspaceId: string, sessionId: string) => void;
  dropSession: (workspaceId: string, sourceId: string, targetId: string, zone: DropZone) => void;
  resizePane: (workspaceId: string, splitId: string, index: number, deltaPx: number, containerPx: number) => void;
  stepResize: StepResizeFn;
  reorganizeLayout: (workspaceId: string) => void;
  applySessionEvent: (workspaceId: string, sessionId: string, event: SessionEvent) => void;
  clearSessionUnread: (workspaceId: string, sessionId: string) => void;
  clearSessionsUnread: (pairs: { workspaceId: string; sessionId: string }[]) => void;
  restoreSessionsUnread: (pairs: { workspaceId: string; sessionId: string }[]) => void;
  updateLiveCwd: (workspaceId: string, sessionId: string, cwd: string) => void;
  markShellReady: (workspaceId: string, sessionId: string) => void;
  setSessionBackgroundActivity: (
    workspaceId: string,
    sessionId: string,
    source: BackgroundSource,
    present: boolean,
  ) => void;
  setSessionScheduled: (workspaceId: string, sessionId: string, scheduled: boolean) => void;
  renameSession: (workspaceId: string, sessionId: string, name: string) => void;
  applyDerivedTitle: (workspaceId: string, sessionId: string, title: string) => void;
  resetSession: (workspaceId: string, sessionId: string) => void;
  flagSession: (workspaceId: string, sessionId: string, flagged: boolean) => void;
  muteSession: (workspaceId: string, sessionId: string, muted: boolean) => void;
  setChatTabActive: (workspaceId: string, sessionId: string, active: boolean) => void;
  setHandoffNote: (workspaceId: string, sessionId: string, note: string) => void;
  markClaudeSessionStarted: (workspaceId: string, sessionId: string) => void;
  markAgentSessionStarted: (workspaceId: string, sessionId: string) => void;
  markSessionAccount: (workspaceId: string, sessionId: string, accountId: string) => void;
  focusAdjacentPane: (direction: "left" | "right" | "up" | "down") => void;
  focusNextBlockedSession: () => boolean;
  focusPreviousBlockedSession: () => boolean;
  jumpToSession: (workspaceId: string, sessionId: string) => void;
};

export async function persistCache(workspaces: Workspace[]) {
  await setPersisted(store, CACHE_KEY, workspaces);
}

export async function persistHistory(history: WorkspaceSnapshot[]) {
  await setPersisted(store, HISTORY_KEY, history);
}

export async function persistSessions(
  layouts: Record<string, WorkspaceLayout>,
  restorable: Record<string, RestorableLayout>,
) {
  const saved: Record<string, RestorableLayout> = {};
  for (const id of new Set([...Object.keys(layouts), ...Object.keys(restorable)])) {
    const layout = layouts[id];
    if (restorable[id]) {
      saved[id] = restorable[id];
      continue;
    }
    // script/file panes don't survive a restart: their command isn't
    // persisted, and file is view-only. log panes DO survive — their
    // invocation is carried in logCommand/logArgs/logCwd (see
    // lib/sessionRestore.ts) — so "log" is deliberately absent from this chain.
    const root = pruneKind(pruneKind(layout.root, "script"), "file");
    const remaining = collectLeaves(root);
    const activeSessionId = remaining.some((l) => l.session.sessionId === layout.activeSessionId)
      ? layout.activeSessionId
      : remaining.length
        ? remaining[remaining.length - 1].session.sessionId
        : "";
    saved[id] = toBlueprint({ ...layout, root, activeSessionId });
  }
  await setPersisted(store, SAVED_KEY, saved);
}

// High-frequency layout writes (focus on every pane click, resize on every
// mousemove tick) coalesce into one trailing write instead of hitting disk each event.
let layoutPersistTimer: ReturnType<typeof setTimeout> | undefined;
export function schedulePersist(get: StoreApi<State>["getState"]) {
  if (layoutPersistTimer) clearTimeout(layoutPersistTimer);
  layoutPersistTimer = setTimeout(() => {
    const { layouts, restorable } = get();
    void persistSessions(layouts, restorable);
  }, LAYOUT_PERSIST_DEBOUNCE_MS);
}

export function deriveLegacyBlueprints(
  legacy: Record<string, WorkspaceLayout> | undefined,
): Record<string, RestorableLayout> {
  if (!legacy) return {};
  const out: Record<string, RestorableLayout> = {};
  for (const [id, layout] of Object.entries(legacy)) out[id] = toBlueprint(layout);
  return out;
}

export async function persistActiveId(id: string | undefined) {
  await setPersisted(store, ACTIVE_KEY, id ?? null);
}

export function upsertHistory(history: WorkspaceSnapshot[], ws: Workspace): WorkspaceSnapshot[] {
  const snapshot: WorkspaceSnapshot = {
    id: ws.id,
    type: ws.type,
    name: ws.name,
    folder: ws.folder,
    folders: ws.folders,
    agentId: ws.agentId,
    remoteHost: ws.remoteHost,
    projectId: ws.projectId,
    lastOpenedAt: Date.now(),
  };
  const filtered = history.filter((h) => {
    if (h.id === ws.id) return false;
    // Deduplicate by identity so re-created workspaces collapse to one entry.
    if (h.folder === ws.folder &&
      h.name === ws.name &&
      h.agentId === ws.agentId &&
      (h.remoteHost ?? null) === (ws.remoteHost ?? null)) return false;
    return true;
  });
  return [snapshot, ...filtered].slice(0, HISTORY_LIMIT);
}

export function sessionCountOf(root: PaneNode | null): number {
  return collectLeaves(root).length;
}

// Every leaf, across every open workspace, whose session matches `predicate`
// — in workspace/leaf order. Shared by collectBlockedQueue and (in
// lib/useTraySync.ts) the tray's unread-session scan, so both traversals
// can't drift apart.
export function collectSessionIds(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  predicate: (session: Session) => boolean,
): { workspaceId: string; sessionId: string }[] {
  return workspaces.flatMap((ws) => {
    const layout = layouts[ws.id];
    if (!layout) return [];
    return collectLeaves(layout.root)
      .filter((l) => predicate(l.session))
      .map((l) => ({ workspaceId: ws.id, sessionId: l.session.sessionId }));
  });
}

// Every blocked session across every open workspace, in workspace/leaf order —
// the shared queue focusNextBlockedSession/focusPreviousBlockedSession cycle
// through and the toolbar position indicator is derived from.
export function collectBlockedQueue(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
): { workspaceId: string; sessionId: string }[] {
  return collectSessionIds(workspaces, layouts, (session) => session.status === "blocked");
}
