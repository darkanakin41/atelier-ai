import { create, type StoreApi } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { LazyStore } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { omitKey } from "@/lib/omitKey";
import { resolveLaunchOptions, type AgentId, type LaunchOptions } from "@/lib/agents";
import { resolveInheritedLaunchDefaults } from "@/lib/resolveInheritedConfig";
import { useRecentFiles } from "./recentFiles";
import { useSettings } from "./settings";
import { revealWorkspacePanelTab } from "@/lib/workspacePanelTab";
import { useProjects } from "./projects";
import { projectLabel } from "@/lib/workspaceGroups";
import {
  reduceStatus,
  countByStatus,
  addBackgroundSource,
  removeBackgroundSource,
  type BackgroundSource,
  type SessionEvent,
} from "@/lib/sessionStatus";
import { TRIGGERS } from "@/lib/notifications";
import { toBlueprint, rehydrate, migrateBlueprint, type RestorableLayout } from "@/lib/sessionRestore";
import { ptyIdFor, type Session, type SplitDirection, type WorkspaceLayout, type PaneNode, type DropZone, type PaneCommandSpec } from "@/lib/workspaceTypes";
import { collectLeaves, makeLeaf, splitLeaf, removeLeaf, dropLeaf, resizeChild, replaceSession, pruneKind, findLeaf, appendRootSplit, reorganizeLayout as reorganizePaneTree } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { findAncestorSplit } from "@/lib/resizeMode";

export type StepResizeFn = (workspaceId: string, sessionId: string, axis: SplitDirection, direction: 1 | -1) => void;

// A pane can't be dragged smaller than this — keeps a terminal usable.
const MIN_PANE_PX = 120;
// Keyboard resize: 5% step per key, 10% minimum. Intentionally a separate constant
// from MIN_PANE_PX — keyboard resize operates on fractions without container-px context.
const KEYBOARD_STEP_FRACTION = 0.05;
const KEYBOARD_MIN_FRACTION = 0.1;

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
function trackTerminalFocus(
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
function migrateWorkspace(raw: Workspace): Workspace {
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
async function migrateToProjects(workspaces: Workspace[]): Promise<Workspace[]> {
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

const STORE_FILE = "workspaces.json";
const CACHE_KEY = "workspaces";
const HISTORY_KEY = "workspace-history";
const LAYOUTS_KEY = "workspace-layouts";
const SAVED_KEY = "saved-sessions";
const ACTIVE_KEY = "active-workspace";
const HISTORY_LIMIT = 20;
const LAYOUT_PERSIST_DEBOUNCE_MS = 800;

const store = new LazyStore(STORE_FILE);

function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    status: kind === "file" ? "idle" : "working",
    launchOptions,
    initialPrompt,
    claudeSessionId: kind === "agent" ? crypto.randomUUID() : undefined,
    scrollbackId: crypto.randomUUID(),
  };
}

// Best-effort: a missing/already-cleared scrollback file isn't an error worth
// surfacing, and there's nothing the caller could do about an IPC failure here.
function clearScrollback(scrollbackId: string | undefined) {
  if (!scrollbackId) return;
  void invoke("scrollback_clear", { id: scrollbackId }).catch(() => {});
}

// The scrollbackId of a pane, read before a state-mutating set() replaces or
// removes it — so its on-disk scrollback can be cleared afterward.
function scrollbackIdOf(
  layouts: Record<string, WorkspaceLayout>,
  workspaceId: string,
  sessionId: string,
): string | undefined {
  return findLeaf(layouts[workspaceId]?.root ?? null, sessionId)?.session.scrollbackId;
}

type State = {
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
  setHandoffNote: (workspaceId: string, sessionId: string, note: string) => void;
  markClaudeSessionStarted: (workspaceId: string, sessionId: string) => void;
  markAgentSessionStarted: (workspaceId: string, sessionId: string) => void;
  markSessionAccount: (workspaceId: string, sessionId: string, accountId: string) => void;
  focusAdjacentPane: (direction: "left" | "right" | "up" | "down") => void;
  focusNextBlockedSession: () => boolean;
  focusPreviousBlockedSession: () => boolean;
  jumpToSession: (workspaceId: string, sessionId: string) => void;
};

async function persistCache(workspaces: Workspace[]) {
  await setPersisted(store, CACHE_KEY, workspaces);
}

async function persistHistory(history: WorkspaceSnapshot[]) {
  await setPersisted(store, HISTORY_KEY, history);
}

async function persistSessions(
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
function schedulePersist() {
  if (layoutPersistTimer) clearTimeout(layoutPersistTimer);
  layoutPersistTimer = setTimeout(() => {
    const { layouts, restorable } = useWorkspaces.getState();
    void persistSessions(layouts, restorable);
  }, LAYOUT_PERSIST_DEBOUNCE_MS);
}

function deriveLegacyBlueprints(
  legacy: Record<string, WorkspaceLayout> | undefined,
): Record<string, RestorableLayout> {
  if (!legacy) return {};
  const out: Record<string, RestorableLayout> = {};
  for (const [id, layout] of Object.entries(legacy)) out[id] = toBlueprint(layout);
  return out;
}

async function persistActiveId(id: string | undefined) {
  await setPersisted(store, ACTIVE_KEY, id ?? null);
}

function upsertHistory(history: WorkspaceSnapshot[], ws: Workspace): WorkspaceSnapshot[] {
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

function sessionCountOf(root: PaneNode | null): number {
  return collectLeaves(root).length;
}

// Structural equality ignoring split ids: reorganizePaneTree always allocates
// fresh ids for the splits it builds, so referential equality can never tell us
// the layout was already a canonical grid. Leaves are reused as-is by that
// function, hence compared by identity.
// Sizes are compared with a tolerance, not exactly: persisted sizes come back
// through normalize()'s division (lib/paneSizes.ts), which can land an epsilon
// away from the freshly-computed equalSizes() value reorganizePaneTree builds.
const SIZE_EPSILON = 1e-9;

function samePaneShape(a: PaneNode | null, b: PaneNode | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type) return false;
  if (a.type === "leaf" || b.type === "leaf") return false;
  return (
    a.direction === b.direction &&
    a.children.length === b.children.length &&
    a.sizes.length === b.sizes.length &&
    a.sizes.every((size, i) => Math.abs(size - b.sizes[i]) < SIZE_EPSILON) &&
    a.children.every((child, i) => samePaneShape(child, b.children[i]))
  );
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

// Shared cycling logic for focusNextBlockedSession/focusPreviousBlockedSession —
// when the active session isn't itself in the queue, "next" lands on the first
// entry and "previous" lands on the last one, mirroring how a cyclic list is
// entered from either end. Returns whether a blocked session was focused, so
// callers (the Ctrl+Enter/Ctrl+Shift+Enter shortcuts) can tell an empty queue,
// or the single-blocked-session case where the only entry is already focused
// (nothing to jump to), apart from a handled keystroke — and let it fall
// through instead of being silently swallowed.
function stepBlockedQueue(get: () => State, direction: 1 | -1): boolean {
  const { workspaces, layouts, activeId } = get();
  const blocked = collectBlockedQueue(workspaces, layouts);
  if (blocked.length === 0) return false;
  const currentIdx = blocked.findIndex(
    (b) => b.workspaceId === activeId && b.sessionId === layouts[activeId ?? ""]?.activeSessionId,
  );
  const nextIdx =
    currentIdx === -1 ? (direction === 1 ? 0 : blocked.length - 1) : (currentIdx + direction + blocked.length) % blocked.length;
  if (nextIdx === currentIdx) return false;
  const target = blocked[nextIdx];
  get().open(target.workspaceId);
  get().focusSession(target.workspaceId, target.sessionId);
  return true;
}

function splitOrSeed(
  layout: WorkspaceLayout,
  targetSessionId: string,
  direction: SplitDirection,
  session: Session,
): PaneNode {
  return layout.root ? splitLeaf(layout.root, targetSessionId, direction, session) : makeLeaf(session);
}

async function toggleFlag(
  get: StoreApi<State>["getState"],
  set: StoreApi<State>["setState"],
  id: string,
  field: "pinned" | "muted",
) {
  const next = get().workspaces.map((w) =>
    w.id === id ? { ...w, [field]: !w[field] } : w,
  );
  set({ workspaces: next });
  await persistCache(next);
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

function markSessionFlagOnce(
  get: StoreApi<State>["getState"],
  set: StoreApi<State>["setState"],
  workspaceId: string,
  sessionId: string,
  field: "claudeSessionStarted" | "agentSessionStarted",
) {
  // These flags are part of the restore blueprint — persist immediately, same
  // as flagSession. No-op (and no persist) if already true or the session isn't
  // found — replaceSession returns the same root reference.
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout || !layout.root) return s;
    const root = replaceSession(layout.root, sessionId, (sess) =>
      sess[field] ? sess : { ...sess, [field]: true },
    );
    if (root === layout.root) return s;
    nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
    return { layouts: nextLayouts };
  });
  if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
}

// Shared by addSessionOfKind and splitPane: both create a session, resolve its
// launch options from the workspace's defaults, and splice it into the layout —
// they differ only in which pane they split off (resolveAnchor) and the direction.
function spawnSession(
  set: StoreApi<State>["setState"],
  get: StoreApi<State>["getState"],
  workspaceId: string,
  resolveAnchor: (layout: WorkspaceLayout) => string,
  direction: SplitDirection,
  kind: Session["kind"],
  override?: LaunchOptions,
  initialPrompt?: string,
) {
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  let nextWorkspaces: Workspace[] | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout) return s;
    const ws = s.workspaces.find((w) => w.id === workspaceId);
    const project = ws ? useProjects.getState().projects.find((p) => p.id === ws.projectId) : undefined;
    const effectiveDefaults = resolveInheritedLaunchDefaults(
      useSettings.getState().defaultLaunchOptions,
      project?.launchDefaults,
      ws?.launchDefaults,
    );
    const launchOptions = kind === "agent" ? resolveLaunchOptions(effectiveDefaults, override) : undefined;
    const session = makeSession(kind, launchOptions, initialPrompt);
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
) {
  // addSessionOfKind is only ever called with "agent" (addSession) or
  // "terminal" (addTerminalSession) — both split horizontally. A horizontal
  // split leaves every existing pane's row count untouched, so rows (what
  // the Claude Code TUI runs out of first) don't shrink as panes accumulate.
  // See #235.
  const direction: SplitDirection = "horizontal";
  spawnSession(set, get, workspaceId, (layout) => layout.activeSessionId, direction, kind, override, initialPrompt);
}

export const useWorkspaces = create<State>()(subscribeWithSelector((set, get) => ({
  workspaces: [],
  history: [],
  activeId: undefined,
  openRequest: 0,
  layouts: {},
  restorable: {},
  lastFocusedTerminalPane: {},
  attachHoverPtyId: null,
  setAttachHoverTarget: (ptyId) => set({ attachHoverPtyId: ptyId }),
  windowFocused: true,
  setWindowFocused: (focused) => set({ windowFocused: focused }),
  loaded: false,
  previewDetections: {},
  previewUrls: {},
  panelRevealRequest: {},
  envEditRequest: {},

  setDetectedPreviewUrl: (workspaceId, url) => {
    if (get().previewDetections[workspaceId] === url) return;
    if (get().previewUrls[workspaceId] === url) return;
    set({ previewDetections: { ...get().previewDetections, [workspaceId]: url } });
    const id = toast(`Dev server detected — ${url.replace(/^https?:\/\//, "")}`, {
      action: {
        label: "Open preview",
        onClick: () => {
          revealWorkspacePanelTab(workspaceId, "preview");
          useWorkspaces.getState().openPreviewPane(workspaceId, url);
          toast.dismiss(id);
        },
      },
    });
  },

  openPreviewPane: (workspaceId, url) => {
    set((s) => {
      if (!s.layouts[workspaceId]) return s;
      const { [workspaceId]: _cleared, ...previewDetections } = s.previewDetections;
      return {
        previewUrls: url !== undefined ? { ...s.previewUrls, [workspaceId]: url } : s.previewUrls,
        previewDetections,
      };
    });
  },

  revealPanel: (workspaceId) => {
    set((s) => ({
      panelRevealRequest: { ...s.panelRevealRequest, [workspaceId]: (s.panelRevealRequest[workspaceId] ?? 0) + 1 },
    }));
  },

  requestEnvEdit: (workspaceId) => {
    set((s) => ({
      envEditRequest: { ...s.envEditRequest, [workspaceId]: (s.envEditRequest[workspaceId] ?? 0) + 1 },
    }));
  },

  load: async () => {
    await useProjects.getState().load();
    // Legacy persisted "board" workspaces (the removed ticketing feature) predate
    // the `type` field being narrowed to "workbench" only — drop them rather than
    // let migrateWorkspace's `?? "workbench"` fallback (a no-op on a truthy
    // "board") coerce them into a broken, folder-less workbench.
    const migratedFrom = (await getPersisted<Workspace[]>(store, CACHE_KEY, []))
      .map(migrateWorkspace)
      .filter((w) => w.type === "workbench");
    // A failure here (e.g. a disk write erroring mid-migration) must not
    // leave `loaded` stuck false forever — fail soft to the un-migrated list
    // (workspaces without a projectId fall into an "Unknown project" bucket
    // in the sidebar rather than bricking the app on the loading screen).
    let cached = migratedFrom;
    try {
      cached = await migrateToProjects(migratedFrom);
      if (cached !== migratedFrom) await persistCache(cached);
    } catch (err) {
      console.error("workspace-project migration failed, continuing un-migrated", err);
    }
    type RawSnapshot = Omit<WorkspaceSnapshot, "type"> & { type?: WorkspaceSnapshot["type"] };
    const history = (await getPersisted<RawSnapshot[]>(store, HISTORY_KEY, []))
      .filter((h) => (h.type ?? "workbench") === "workbench")
      .map((h): WorkspaceSnapshot => ({ ...h, type: "workbench" }));
    const savedActiveId = await getPersisted<string | undefined>(store, ACTIVE_KEY, undefined);

    const savedSessions =
      (await store.get<Record<string, RestorableLayout>>(SAVED_KEY)) ??
      deriveLegacyBlueprints(await store.get<Record<string, WorkspaceLayout>>(LAYOUTS_KEY));

    const layouts: Record<string, WorkspaceLayout> = {};
    const restorable: Record<string, RestorableLayout> = {};
    for (const [id, raw] of Object.entries(savedSessions)) {
      if (cached.some((w) => w.id === id)) {
        const bp = migrateBlueprint(raw as RestorableLayout);
        restorable[id] = bp;
        layouts[id] = { root: null, activeSessionId: "" };
      }
    }

    set({ workspaces: cached, history, layouts, restorable, loaded: true });
    if (savedActiveId && cached.some((w) => w.id === savedActiveId)) get().open(savedActiveId);
  },

  create: async ({ name, folder, folders, agentId, remoteHost, projectId, env, setup, run, launchDefaults }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = {
      id,
      type: "workbench",
      name,
      folder,
      folders,
      agentId,
      remoteHost,
      projectId,
      env,
      setup,
      run,
      launchDefaults,
      createdAt: Date.now(),
      sessionCount: 0,
    };
    const next = [...get().workspaces, ws];
    set({ workspaces: next });
    await persistCache(next);
    return id;
  },

  rename: async (id, name) => {
    const next = get().workspaces.map((w) => (w.id === id ? { ...w, name } : w));
    const history = get().history.map((h) => (h.id === id ? { ...h, name } : h));
    set({ workspaces: next, history });
    await persistCache(next);
    await persistHistory(history);
  },

  updateConfig: async (workspaceId, config) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId
        ? {
            ...w,
            env: config.env && Object.keys(config.env).length ? config.env : undefined,
            setup: config.setup || undefined,
            run: config.run || undefined,
            configMigrated: true,
          }
        : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },

  updateLaunchDefaults: async (workspaceId, launchDefaults) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, launchDefaults } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },

  updateAccount: async (workspaceId, accountId) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, accountId } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },

  updateAgent: async (workspaceId, agentId) => {
    const next = get().workspaces.map((w) =>
      w.id === workspaceId ? { ...w, agentId } : w,
    );
    const history = get().history.map((h) =>
      h.id === workspaceId ? { ...h, agentId } : h,
    );
    set({ workspaces: next, history });
    await persistCache(next);
    await persistHistory(history);
  },

  togglePin: (id) => toggleFlag(get, set, id, "pinned"),

  toggleMute: (id) => toggleFlag(get, set, id, "muted"),

  setProject: async (id, projectId) => {
    const next = get().workspaces.map((w) => (w.id === id ? { ...w, projectId } : w));
    set({ workspaces: next });
    await persistCache(next);
  },

  remove: async (id) => {
    const { [id]: removedLayout, ...remainingLayouts } = get().layouts;
    const remainingRestorable = omitKey(get().restorable, id);
    const remainingLastFocused = omitKey(get().lastFocusedTerminalPane, id);
    const remainingPreviewDetections = omitKey(get().previewDetections, id);
    const remainingPreviewUrls = omitKey(get().previewUrls, id);
    const remainingPanelRevealRequest = omitKey(get().panelRevealRequest, id);
    const remainingEnvEditRequest = omitKey(get().envEditRequest, id);
    // A removed workspace's id is never reused, so a stale entry would
    // otherwise sit in recentFiles (and its persisted store) for the rest of
    // the app's lifetime, re-copied on every add() for any other live workspace.
    useRecentFiles.getState().clear(id);
    void useSettings.getState().clearWorkspaceLayout(id);
    for (const leaf of collectLeaves(removedLayout?.root ?? null)) {
      clearScrollback(leaf.session.scrollbackId);
    }
    const wasActive = get().activeId === id;
    const next = get().workspaces.filter((w) => w.id !== id);
    const activeId = wasActive ? undefined : get().activeId;
    set({
      workspaces: next,
      layouts: remainingLayouts,
      restorable: remainingRestorable,
      lastFocusedTerminalPane: remainingLastFocused,
      previewDetections: remainingPreviewDetections,
      previewUrls: remainingPreviewUrls,
      panelRevealRequest: remainingPanelRevealRequest,
      envEditRequest: remainingEnvEditRequest,
      activeId,
    });
    await persistCache(next);
    await persistSessions(remainingLayouts, remainingRestorable);
    if (wasActive) await persistActiveId(undefined);
  },

  removeHistoryEntry: async (id) => {
    const history = get().history.filter((h) => h.id !== id);
    set({ history });
    await persistHistory(history);
  },

  clearHistory: async () => {
    set({ history: [] });
    await persistHistory([]);
  },

  open: (id) => {
    const s = get();
    const ws = s.workspaces.find((w) => w.id === id);
    if (!ws) return;
    const now = Date.now();
    const history = upsertHistory(s.history, { ...ws, lastOpenedAt: now });
    let workspaces = s.workspaces.map((w) => (w.id === id ? { ...w, lastOpenedAt: now } : w));

    let layout: WorkspaceLayout = s.layouts[id] ?? { root: null, activeSessionId: "" };
    let restorable = s.restorable;

    if (s.restorable[id] && !layout.root) {
      const bp = s.restorable[id];
      const { root, activeSessionId } = rehydrate(bp);
      layout = { root, activeSessionId };
      const { [id]: _consumed, ...rest } = s.restorable;
      restorable = rest;
      workspaces = workspaces.map((w) => (w.id === id ? { ...w, sessionCount: collectLeaves(root).length } : w));
    }

    if (layout.root) {
      const unreadLeaves = collectLeaves(layout.root).filter((l) => l.session.unread);
      let root = layout.root;
      for (const leaf of unreadLeaves) {
        root = replaceSession(root, leaf.session.sessionId, (sess) => ({ ...sess, unread: false })) ?? root;
      }
      if (root !== layout.root) layout = { ...layout, root };
    }

    // Seed the terminal-pane tracker from the rehydrated/active layout, so
    // grab-mode Attach (#205) has a target right after a restart — before the
    // user explicitly focuses any pane. No-ops if the active pane isn't
    // terminal-kind (see trackTerminalFocus).
    let lastFocusedTerminalPane = s.lastFocusedTerminalPane;
    if (layout.root && layout.activeSessionId) {
      const activeLeaf = findLeaf(layout.root, layout.activeSessionId);
      if (activeLeaf) {
        lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, id, activeLeaf.session);
      }
    }

    const layouts = { ...s.layouts, [id]: layout };
    set({ activeId: id, openRequest: s.openRequest + 1, workspaces, history, layouts, restorable, lastFocusedTerminalPane });
    if (history !== s.history) void persistHistory(history);
    void persistCache(workspaces);
    void persistSessions(layouts, restorable);
    void persistActiveId(id);
  },

  addSession: (workspaceId, override) => addSessionOfKind(set, get, workspaceId, "agent", override),

  addTerminalSession: (workspaceId) => addSessionOfKind(set, get, workspaceId, "terminal"),

  runScript: (workspaceId, spec) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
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
    else if (focusedExisting) schedulePersist();
  },

  addLogSession: (workspaceId, spec) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session: Session = {
        ...makeSession("log"),
        name: spec.name,
        logCommand: spec.command,
        logArgs: spec.args,
        logCwd: spec.cwd,
        logInvocation: spec.invocation,
        logFolder: spec.folder,
      };
      const root = appendRootSplit(layout.root, "vertical", session, 0.3);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      return { workspaces: nextWorkspaces, layouts: nextLayouts };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  openFile: (workspaceId, file) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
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
    else if (focusedExisting) schedulePersist();
  },

  splitPane: (workspaceId, sessionId, direction, kind, override) => {
    spawnSession(set, get, workspaceId, () => sessionId, direction, kind, override);
  },

  closeSession: (workspaceId, sessionId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    const scrollbackId = scrollbackIdOf(get().layouts, workspaceId, sessionId);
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
      clearScrollback(scrollbackId);
    }
    if (nextWorkspaces) void persistCache(nextWorkspaces);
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
    schedulePersist();
  },

  dropSession: (workspaceId, sourceId, targetId, zone) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = dropLeaf(layout.root, sourceId, targetId, zone);
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  resizePane: (workspaceId, splitId, index, deltaPx, containerPx) => {
    if (containerPx <= 0) return;
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = resizeChild(layout.root, splitId, index, deltaPx / containerPx, MIN_PANE_PX / containerPx);
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) schedulePersist();
  },

  reorganizeLayout: (workspaceId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout?.root) return s;
      const root = reorganizePaneTree(layout.root);
      if (samePaneShape(root, layout.root)) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) schedulePersist();
  },

  stepResize: (workspaceId, sessionId, axis, direction) => {
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout?.root) return s;
      const info = findAncestorSplit(layout.root, sessionId, axis);
      if (!info) return s;
      const { splitId, childIndex, childCount } = info;
      const isLast = childIndex === childCount - 1;
      const handleIndex = isLast ? childIndex - 1 : childIndex;
      const delta = isLast
        ? -direction * KEYBOARD_STEP_FRACTION
        : direction * KEYBOARD_STEP_FRACTION;
      const root = resizeChild(layout.root, splitId, handleIndex, delta, KEYBOARD_MIN_FRACTION);
      if (root === layout.root) return s;
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
    });
    schedulePersist();
  },

  applySessionEvent: (workspaceId, sessionId, event) => {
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
      const nextStatus = reduceStatus(existing.status, event, existing.kind);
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
      if (
        nextStatus === existing.status &&
        unread === existing.unread &&
        backgroundActivity === existing.backgroundActivity &&
        scheduled === existing.scheduled
      ) {
        return s;
      }
      const root = replaceSession(layout.root, sessionId, (sess) => ({
        ...sess,
        status: nextStatus,
        unread,
        backgroundActivity,
        scheduled,
      }));
      if (root === layout.root) return s;
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
    });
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

  setSessionBackgroundActivity: (workspaceId, sessionId, source, present) => {
    // Runtime-only, like updateLiveCwd/markShellReady — not persisted to the
    // restore blueprint. addBackgroundSource/removeBackgroundSource return the
    // same array reference on a no-op, so replaceSession's identity check
    // below skips a re-render when a detector reports no change.
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => {
        const current = sess.backgroundActivity ?? [];
        const next = present ? addBackgroundSource(current, source) : removeBackgroundSource(current, source);
        return next === current ? sess : { ...sess, backgroundActivity: next };
      });
      if (root === layout.root) return s;
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
    });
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
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const before = findLeaf(layout.root, sessionId)?.session;
      const root = replaceSession(layout.root, sessionId, (sess) => ({
        ...sess,
        epoch: (sess.epoch ?? 0) + 1,
        status: "working" as const,
        unread: false,
        // The pre-reset pty (and anything tracked under it, e.g. background-
        // shell detection) is gone — a stale "shell" source must not survive
        // onto the fresh epoch's session. Same for a stale scheduled-wakeup
        // flag: the fresh epoch's session is a brand-new conversation with no
        // loop armed yet.
        backgroundActivity: undefined,
        scheduled: undefined,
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

  flagSession: (workspaceId, sessionId, flagged) =>
    toggleSessionField(get, set, workspaceId, sessionId, "flagged", flagged, (v) => v || undefined),

  muteSession: (workspaceId, sessionId, muted) =>
    toggleSessionField(get, set, workspaceId, sessionId, "muted", muted, (v) => v || undefined),

  setHandoffNote: (workspaceId, sessionId, note) =>
    toggleSessionField(get, set, workspaceId, sessionId, "handoffNote", note, (v) => v?.trim() || undefined),

  markClaudeSessionStarted: (workspaceId, sessionId) =>
    markSessionFlagOnce(get, set, workspaceId, sessionId, "claudeSessionStarted"),

  markAgentSessionStarted: (workspaceId, sessionId) =>
    markSessionFlagOnce(get, set, workspaceId, sessionId, "agentSessionStarted"),

  markSessionAccount: (workspaceId, sessionId, accountId) => {
    // accountId is part of the restore blueprint (usage attribution needs it
    // after a restart too) — persist immediately, same as markClaudeSessionStarted.
    // No-op (and no persist) if already set to this value or the session isn't
    // found — replaceSession returns the same root reference.
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout || !layout.root) return s;
      const root = replaceSession(layout.root, sessionId, (sess) =>
        sess.accountId === accountId ? sess : { ...sess, accountId },
      );
      if (root === layout.root) return s;
      nextLayouts = { ...s.layouts, [workspaceId]: { ...layout, root } };
      return { layouts: nextLayouts };
    });
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

  focusAdjacentPane: (direction) => {
    const { activeId, layouts } = get();
    if (!activeId) return;
    const layout = layouts[activeId];
    if (!layout || !layout.root) return;
    const leaves = collectLeaves(layout.root);
    if (leaves.length < 2) return;
    const currentIdx = leaves.findIndex((l) => l.session.sessionId === layout.activeSessionId);
    if (currentIdx === -1) return;
    // Navigation uses linear leaf order, not spatial geometry.
    // "up"/"left" = previous leaf; "down"/"right" = next leaf.
    const delta = direction === "left" || direction === "up" ? -1 : 1;
    const nextIdx = currentIdx + delta;
    if (nextIdx < 0 || nextIdx >= leaves.length) return;
    get().focusSession(activeId, leaves[nextIdx].session.sessionId);
  },

  focusNextBlockedSession: () => stepBlockedQueue(get, 1),

  focusPreviousBlockedSession: () => stepBlockedQueue(get, -1),

  jumpToSession: (workspaceId, sessionId) => {
    get().open(workspaceId);
    get().focusSession(workspaceId, sessionId);
  },
})));

export const useActiveWorkspace = () =>
  useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId));

export const useActiveLayout = () =>
  useWorkspaces((s) => (s.activeId ? s.layouts[s.activeId] : undefined));

// The last-focused terminal-kind pane for a given workspace (see
// TERMINAL_PANE_KINDS/trackTerminalFocus) — undefined if none has been
// focused yet, or the tracked pane was closed with no live fallback.
// Returns the raw string | undefined from state, never a new literal, so
// it's stable across renders per the project's Zustand selector convention.
export const useLastFocusedTerminalPane = (workspaceId: string) =>
  useWorkspaces((s) => s.lastFocusedTerminalPane[workspaceId]);

// The display label (same convention as SessionPane's tab label — a custom
// name, or the kind/index default) of the last-focused terminal pane, so
// UI routing feedback to it (grab-mode Attach, #328) can name its actual
// destination instead of a raw, invisible pty id.
export const useLastFocusedTerminalPaneLabel = (workspaceId: string): string | undefined =>
  useWorkspaces((s) => {
    const ptyId = s.lastFocusedTerminalPane[workspaceId];
    if (!ptyId) return undefined;
    const leaves = collectLeaves(s.layouts[workspaceId]?.root ?? null);
    const index = leaves.findIndex((l) => ptyIdFor(l.session) === ptyId);
    if (index === -1) return undefined;
    return sessionLabel(leaves[index].session, index);
  });

// Global "needs a human" count — sums blocked sessions (leaves in the pane
// tree, not workspaces) across every open workspace. Single source of truth
// for the header chip, StatusBar chip, and (via Sidebar/WorkspaceRow) the
// per-workspace badge, so they can't disagree with each other.
export const useBlockedSessionCount = () =>
  useWorkspaces((s) =>
    Object.values(s.layouts).reduce(
      (sum, layout) => sum + countByStatus(collectLeaves(layout.root).map((l) => l.session), "blocked"),
      0,
    ),
  );
