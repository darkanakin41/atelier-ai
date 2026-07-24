import { create, type StoreApi } from "zustand";
import { subscribeWithSelector } from "zustand/middleware";
import { LazyStore } from "@tauri-apps/plugin-store";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import type { BoardDescriptor, Provider, Ticket, Workspace as BackendWorkspace } from "@atelier/shared";
import { getPersisted, setPersisted } from "@/lib/lazyStorePersist";
import { resolveLaunchOptions, type AgentId, type LaunchOptions } from "@/lib/agents";
import { composeTicketMarkdown } from "@/lib/ticketMarkdown";
import { useBackend } from "./backend";
import { useMachine } from "./machine";
import type { BackendClient } from "@/lib/backendClient";
import { reduceStatus, countByStatus, type SessionEvent } from "@/lib/sessionStatus";
import { toBlueprint, rehydrate, migrateBlueprint, type RestorableLayout } from "@/lib/sessionRestore";
import { ptyIdFor, type Session, type SplitDirection, type WorkspaceLayout, type PaneNode, type DropZone, type PaneCommandSpec } from "@/lib/workspaceTypes";
import { collectLeaves, makeLeaf, splitLeaf, removeLeaf, dropLeaf, resizeChild, replaceSession, pruneKind, findLeaf, appendRootSplit } from "@/lib/paneTree";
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
const TERMINAL_PANE_KINDS = new Set<Session["kind"]>(["agent", "terminal", "watch", "script"]);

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
  // "workbench" = agent/terminal panes (default); "board" = a ticket browser, no folder/PTY.
  type: "workbench" | "board";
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
  // Which paired machine's filesystem this workspace's folder lives on. Null
  // for remoteHost workspaces (launchable from any machine via SSH) and for
  // workspaces created before machine pairing existed.
  homeMachineId?: string | null;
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
  // Present only on board spaces.
  board?: BoardDescriptor;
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

export type WorkspaceSnapshot = {
  id: string;
  type: "workbench" | "board";
  name: string;
  folder: string;
  folders?: string[];
  agentId: AgentId;
  remoteHost?: string;
  lastOpenedAt: number;
};

const STORE_FILE = "workspaces.json";
const CACHE_KEY = "workspaces";
const HISTORY_KEY = "workspace-history";
const LAYOUTS_KEY = "workspace-layouts";
const SAVED_KEY = "saved-sessions";
const PENDING_KEY = "workspace-pending";
const ACTIVE_KEY = "active-workspace";
const HISTORY_LIMIT = 20;
const LAYOUT_PERSIST_DEBOUNCE_MS = 800;

const store = new LazyStore(STORE_FILE);

function makeSession(
  kind: Session["kind"] = "agent",
  launchOptions?: LaunchOptions,
  initialPrompt?: string,
  linkedTicket?: Session["linkedTicket"],
): Session {
  return {
    sessionId: crypto.randomUUID(),
    kind,
    status: kind === "preview" || kind === "file" ? "idle" : "working",
    launchOptions,
    initialPrompt,
    linkedTicket,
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

// A target workbench for "send to agent". Local-only for v1 — the TICKET.md is
// written by a local Rust command, so remote workspaces are not offered.
export type SendTarget =
  | { kind: "existing"; workspaceId: string }
  | { kind: "new"; name: string; folder: string; agentId: AgentId; launchDefaults?: LaunchOptions };

type State = {
  workspaces: Workspace[];
  history: WorkspaceSnapshot[];
  activeId?: string;
  layouts: Record<string, WorkspaceLayout>;
  restorable: Record<string, RestorableLayout>;
  // The most recently focused terminal-kind (see TERMINAL_PANE_KINDS) session
  // per workspace — distinct from layouts[workspaceId].activeSessionId, which
  // tracks the active pane of ANY kind (including preview/file). Runtime-only,
  // not persisted: used to route grab-mode Attach feedback (#205) to the
  // agent/terminal session the user was actually working with.
  lastFocusedTerminalPane: Record<string, string>;
  loaded: boolean;
  pendingSync: string[];
  previewDetections: Record<string, string>;
  setDetectedPreviewUrl: (workspaceId: string, url: string) => void;
  openPreviewPane: (workspaceId: string, url?: string) => void;

  load: () => Promise<void>;
  probe: () => Promise<void>;
  create: (input: { name: string; folder: string; folders?: string[]; agentId: AgentId; remoteHost?: string; env?: Record<string, string>; setup?: string; run?: string; launchDefaults?: LaunchOptions }) => Promise<string>;
  createBoard: (input: { name: string } & BoardDescriptor) => Promise<string>;
  updateBoardQuery: (id: string, query: BoardDescriptor["query"]) => Promise<void>;
  sendTicketToAgent: (input: { ticket: Ticket; target: SendTarget; connectionId: string; provider: Provider }) => Promise<void>;
  rename: (id: string, name: string) => Promise<void>;
  updateConfig: (workspaceId: string, config: { env?: Record<string, string>; setup?: string; run?: string }) => Promise<void>;
  updateLaunchDefaults: (workspaceId: string, launchDefaults: LaunchOptions) => Promise<void>;
  updateAgent: (workspaceId: string, agentId: AgentId) => Promise<void>;
  updateAccount: (workspaceId: string, accountId: string | undefined) => Promise<void>;
  togglePin: (id: string) => Promise<void>;
  toggleMute: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  removeHistoryEntry: (id: string) => Promise<void>;
  clearHistory: () => Promise<void>;

  open: (id: string) => void;
  deactivate: () => void;
  addSession: (workspaceId: string, override?: LaunchOptions) => void;
  addTerminalSession: (workspaceId: string) => void;
  addWatchSession: (workspaceId: string, watchSessionId: string) => void;
  runScript: (workspaceId: string, spec: PaneCommandSpec) => void;
  addLogSession: (workspaceId: string, spec: PaneCommandSpec) => void;
  openFile: (workspaceId: string, file: { name: string; path: string }) => void;
  splitPane: (workspaceId: string, sessionId: string, direction: SplitDirection, kind: Session["kind"]) => void;
  closeSession: (workspaceId: string, sessionId: string) => void;
  focusSession: (workspaceId: string, sessionId: string) => void;
  dropSession: (workspaceId: string, sourceId: string, targetId: string, zone: DropZone) => void;
  resizePane: (workspaceId: string, splitId: string, index: number, deltaPx: number, containerPx: number) => void;
  stepResize: StepResizeFn;
  applySessionEvent: (workspaceId: string, sessionId: string, event: SessionEvent) => void;
  updateLiveCwd: (workspaceId: string, sessionId: string, cwd: string) => void;
  markShellReady: (workspaceId: string, sessionId: string) => void;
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
  focusNextBlockedSession: () => void;
  jumpToSession: (workspaceId: string, sessionId: string) => void;
};

function fromBackend(bw: BackendWorkspace, local?: Workspace): Workspace {
  return {
    id: bw.id,
    type: "workbench",
    name: bw.name,
    folder: bw.folder,
    agentId: bw.agentId as AgentId,
    remoteHost: bw.remoteHost ?? undefined,
    homeMachineId: bw.homeMachineId,
    createdAt: new Date(bw.createdAt).getTime(),
    folders: local?.folders,
    env: local?.env,
    setup: local?.setup,
    run: local?.run,
    configMigrated: local?.configMigrated,
    lastOpenedAt: local?.lastOpenedAt,
    sessionCount: local?.sessionCount ?? 0,
    pinned: local?.pinned,
    muted: local?.muted,
    accountId: local?.accountId,
  };
}

function toBackendPatch(ws: Workspace) {
  return {
    name: ws.name,
    folder: ws.folder,
    agentId: ws.agentId,
    remoteHost: ws.remoteHost ?? null,
    homeMachineId: ws.homeMachineId ?? null,
  };
}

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
    // watch/script/preview/file panes don't survive a restart: their command
    // (script) or backing session (watch) isn't persisted, and preview/file
    // are view-only. log panes DO survive — their invocation is carried in
    // logCommand/logArgs/logCwd (see lib/sessionRestore.ts) — so "log" is
    // deliberately absent from this chain.
    const root = pruneKind(pruneKind(pruneKind(pruneKind(layout.root, "watch"), "script"), "preview"), "file");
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

async function persistPending(pending: string[]) {
  await setPersisted(store, PENDING_KEY, pending);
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
    lastOpenedAt: Date.now(),
  };
  const filtered = history.filter((h) => {
    if (h.id === ws.id) return false;
    // For workbenches, also deduplicate by identity so re-created workspaces
    // collapse to one entry. Boards use id-only dedup (empty folder would
    // otherwise incorrectly merge unrelated boards).
    if (ws.type === "workbench" && h.type === "workbench" &&
      h.folder === ws.folder &&
      h.name === ws.name &&
      h.agentId === ws.agentId &&
      (h.remoteHost ?? null) === (ws.remoteHost ?? null)) return false;
    return true;
  });
  return [snapshot, ...filtered].slice(0, HISTORY_LIMIT);
}

async function syncPending(
  pending: string[],
  workspaces: Workspace[],
  client: BackendClient,
): Promise<string[]> {
  const failed: string[] = [];
  for (const id of pending) {
    const ws = workspaces.find((w) => w.id === id);
    try {
      if (ws) {
        // Try update; if 404 the workspace was never created in backend → create it
        try {
          await client.updateWorkspace(id, toBackendPatch(ws));
        } catch {
          await client.createWorkspace({ id, ...toBackendPatch(ws) });
        }
      } else {
        await client.deleteWorkspace(id);
      }
    } catch {
      failed.push(id);
    }
  }
  return failed;
}

function sessionCountOf(root: PaneNode | null): number {
  return collectLeaves(root).length;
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

// Fixed pointer appended to every new agent session's initialPrompt, so the
// agent checks the cross-session scratch memory before starting. Only applies
// on session creation (addSessionOfKind) — resetSession preserves whatever
// initialPrompt a session already has, so a resume never re-appends it.
const SCRATCH_MEMORY_POINTER =
  "Check ./.atelier/scratch-memory.md for durable notes from past sessions before starting, if it exists.";

function composeAgentInitialPrompt(instruction?: string): string {
  return instruction ? `${instruction}\n\n${SCRATCH_MEMORY_POINTER}` : SCRATCH_MEMORY_POINTER;
}

function addSessionOfKind(
  set: StoreApi<State>["setState"],
  workspaceId: string,
  kind: Session["kind"],
  override?: LaunchOptions,
  initialPrompt?: string,
  linkedTicket?: Session["linkedTicket"],
) {
  const direction: SplitDirection = kind === "terminal" ? "horizontal" : "vertical";
  let nextLayouts: Record<string, WorkspaceLayout> | undefined;
  let nextWorkspaces: Workspace[] | undefined;
  set((s) => {
    const layout = s.layouts[workspaceId];
    if (!layout) return s;
    const ws = s.workspaces.find((w) => w.id === workspaceId);
    const launchOptions = kind === "agent" ? resolveLaunchOptions(ws?.launchDefaults, override) : undefined;
    const prompt = kind === "agent" ? composeAgentInitialPrompt(initialPrompt) : initialPrompt;
    const session = makeSession(kind, launchOptions, prompt, linkedTicket);
    const root: PaneNode = splitOrSeed(layout, layout.activeSessionId, direction, session);
    nextWorkspaces = s.workspaces.map((w) =>
      w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
    );
    nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
    const lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, session);
    return { workspaces: nextWorkspaces, layouts: nextLayouts, lastFocusedTerminalPane };
  });
  if (nextWorkspaces) void persistCache(nextWorkspaces);
  if (nextLayouts) void persistSessions(nextLayouts, useWorkspaces.getState().restorable);
}

export const useWorkspaces = create<State>()(subscribeWithSelector((set, get) => ({
  workspaces: [],
  history: [],
  activeId: undefined,
  layouts: {},
  restorable: {},
  lastFocusedTerminalPane: {},
  loaded: false,
  pendingSync: [],
  previewDetections: {},

  setDetectedPreviewUrl: (workspaceId, url) => {
    if (get().previewDetections[workspaceId] === url) return;
    const layout = get().layouts[workspaceId];
    const activeUrl = layout
      ? collectLeaves(layout.root).find((l) => l.session.kind === "preview")?.session.previewUrl
      : undefined;
    if (activeUrl === url) return;
    set({ previewDetections: { ...get().previewDetections, [workspaceId]: url } });
    const id = toast(`Dev server detected — ${url.replace(/^https?:\/\//, "")}`, {
      action: {
        label: "Open preview",
        onClick: () => {
          useWorkspaces.getState().openPreviewPane(workspaceId, url);
          toast.dismiss(id);
        },
      },
    });
  },

  openPreviewPane: (workspaceId, url) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    let focusedExisting = false;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const { [workspaceId]: _cleared, ...previewDetections } = s.previewDetections;
      const existing = collectLeaves(layout.root).find((l) => l.session.kind === "preview");
      if (existing) {
        focusedExisting = true;
        const root = url
          ? replaceSession(layout.root!, existing.session.sessionId, (sess) => ({ ...sess, previewUrl: url }))
          : layout.root!;
        return {
          layouts: { ...s.layouts, [workspaceId]: { root, activeSessionId: existing.session.sessionId } },
          previewDetections,
        };
      }
      const session: Session = { ...makeSession("preview"), previewUrl: url };
      const root = appendRootSplit(layout.root, "horizontal", session, 0.35);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      return { workspaces: nextWorkspaces, layouts: nextLayouts, previewDetections };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
    else if (focusedExisting) schedulePersist();
  },

  load: async () => {
    // Load local cache first for immediate display
    const cached = (await getPersisted<Workspace[]>(store, CACHE_KEY, [])).map(migrateWorkspace);
    type RawSnapshot = Omit<WorkspaceSnapshot, "type"> & { type?: WorkspaceSnapshot["type"] };
    const history = (await getPersisted<RawSnapshot[]>(store, HISTORY_KEY, []))
      .map((h): WorkspaceSnapshot => ({ type: "workbench", ...h }));
    const pending = await getPersisted<string[]>(store, PENDING_KEY, []);
    const savedActiveId = await getPersisted<string | undefined>(store, ACTIVE_KEY, undefined);
    const restoreActive = (list: Workspace[]) => {
      if (savedActiveId && list.some((w) => w.id === savedActiveId)) get().open(savedActiveId);
    };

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

    set({ workspaces: cached, history, layouts, restorable, loaded: true, pendingSync: pending });

    // Try backend
    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      const backendWs = await client.getWorkspaces();
      markOnline();

      // Board spaces are local-only; only workbenches sync to the backend.
      const localWorkbenches = cached.filter((w) => w.type === "workbench");
      const localBoards = cached.filter((w) => w.type === "board");

      // One-time migration: local has workbenches but backend is empty
      if (backendWs.length === 0 && localWorkbenches.length > 0) {
        await Promise.all(
          localWorkbenches.map((ws) =>
            client.createWorkspace({ id: ws.id, ...toBackendPatch(ws) }),
          ),
        );
        set({ pendingSync: [] });
        await persistPending([]);
        restoreActive(cached);
        return;
      }

      // Sync pending mutations (boards never sync — only workbenches reach the backend)
      if (pending.length > 0) {
        const stillPending = await syncPending(pending, localWorkbenches, client);
        set({ pendingSync: stillPending });
        await persistPending(stillPending);
      }

      // Merge backend data with local-only fields (env, lastOpenedAt, sessionCount),
      // then re-append local-only board spaces (the backend never holds them).
      const localById = Object.fromEntries(cached.map((w) => [w.id, w]));
      const merged = [...backendWs.map((bw) => fromBackend(bw, localById[bw.id])), ...localBoards];
      set({ workspaces: merged });
      await persistCache(merged);
      restoreActive(merged);
    } catch {
      markOffline();
      restoreActive(cached);
    }
  },

  probe: async () => {
    const { client, online, markOnline, markOffline } = useBackend.getState();
    try {
      await client.health();
      if (!online) {
        markOnline();
        const { pendingSync, workspaces } = get();
        if (pendingSync.length > 0) {
          const workbenches = workspaces.filter((w) => w.type === "workbench");
          const stillPending = await syncPending(pendingSync, workbenches, client);
          set({ pendingSync: stillPending });
          await persistPending(stillPending);
        }
      }
    } catch {
      markOffline();
    }
  },

  create: async ({ name, folder, folders, agentId, remoteHost, env, setup, run, launchDefaults }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = {
      id,
      type: "workbench",
      name,
      folder,
      folders,
      agentId,
      remoteHost,
      // SSH workspaces stay launchable from anywhere (no home machine); local
      // workspaces are homed on whichever machine creates them.
      homeMachineId: remoteHost ? null : useMachine.getState().machineId,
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

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.createWorkspace({ id, ...toBackendPatch(ws) });
      markOnline();
    } catch {
      markOffline();
      const pending = [...get().pendingSync, id];
      set({ pendingSync: pending });
      await persistPending(pending);
    }

    return id;
  },

  createBoard: async ({ name, connectionId, provider, query }) => {
    const id = crypto.randomUUID();
    const ws: Workspace = {
      id,
      type: "board",
      name,
      // A board never launches an agent; folder/agentId are unused placeholders.
      folder: "",
      agentId: "claude",
      board: { connectionId, provider, query },
      createdAt: Date.now(),
      sessionCount: 0,
    };
    const next = [...get().workspaces, ws];
    set({ workspaces: next });
    await persistCache(next);
    // Boards are local-only — no backend sync.
    return id;
  },

  updateBoardQuery: async (id, query) => {
    const next = get().workspaces.map((w) =>
      w.id === id && w.board ? { ...w, board: { ...w.board, query } } : w,
    );
    set({ workspaces: next });
    await persistCache(next);
  },

  sendTicketToAgent: async ({ ticket, target, connectionId, provider }) => {
    const { relPath, content, instruction } = composeTicketMarkdown(ticket);

    let workspaceId: string;
    let folder: string;
    if (target.kind === "existing") {
      const ws = get().workspaces.find((w) => w.id === target.workspaceId);
      // Local workbenches only — a remote folder can't be written by the local command.
      if (!ws || ws.type !== "workbench" || ws.remoteHost) return;
      workspaceId = ws.id;
      folder = ws.folder;
    } else {
      workspaceId = await get().create({ name: target.name, folder: target.folder, agentId: target.agentId, launchDefaults: target.launchDefaults });
      folder = target.folder;
    }

    get().open(workspaceId);
    await invoke("write_atelier_file", { folder, relPath, content });
    addSessionOfKind(set, workspaceId, "agent", undefined, instruction, {
      connectionId,
      provider,
      key: ticket.key,
      url: ticket.url,
    });
  },

  rename: async (id, name) => {
    const next = get().workspaces.map((w) => (w.id === id ? { ...w, name } : w));
    const history = get().history.map((h) => (h.id === id ? { ...h, name } : h));
    set({ workspaces: next, history });
    await persistCache(next);
    await persistHistory(history);

    const ws = next.find((w) => w.id === id);
    if (!ws) return;

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.updateWorkspace(id, { name });
      markOnline();
    } catch {
      markOffline();
      const pending = get().pendingSync.includes(id)
        ? get().pendingSync
        : [...get().pendingSync, id];
      set({ pendingSync: pending });
      await persistPending(pending);
    }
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

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.updateWorkspace(workspaceId, { agentId });
      markOnline();
    } catch {
      markOffline();
      const pending = get().pendingSync.includes(workspaceId)
        ? get().pendingSync
        : [...get().pendingSync, workspaceId];
      set({ pendingSync: pending });
      await persistPending(pending);
    }
  },

  togglePin: (id) => toggleFlag(get, set, id, "pinned"),

  toggleMute: (id) => toggleFlag(get, set, id, "muted"),

  remove: async (id) => {
    const isBoard = get().workspaces.find((w) => w.id === id)?.type === "board";
    const { [id]: removedLayout, ...remainingLayouts } = get().layouts;
    const { [id]: _restorable, ...remainingRestorable } = get().restorable;
    const { [id]: _lastFocused, ...remainingLastFocused } = get().lastFocusedTerminalPane;
    for (const leaf of collectLeaves(removedLayout?.root ?? null)) {
      clearScrollback(leaf.session.scrollbackId);
    }
    const wasActive = get().activeId === id;
    const next = get().workspaces.filter((w) => w.id !== id);
    const activeId = wasActive ? undefined : get().activeId;
    const pending = get().pendingSync.filter((p) => p !== id);
    set({ workspaces: next, layouts: remainingLayouts, restorable: remainingRestorable, lastFocusedTerminalPane: remainingLastFocused, activeId, pendingSync: pending });
    await persistCache(next);
    await persistSessions(remainingLayouts, remainingRestorable);
    await persistPending(pending);
    if (wasActive) await persistActiveId(undefined);

    // Boards are local-only — nothing to delete in the backend.
    if (isBoard) return;

    const { client, markOnline, markOffline } = useBackend.getState();
    try {
      await client.deleteWorkspace(id);
      markOnline();
    } catch {
      markOffline();
      // Workspace no longer exists locally, so syncPending will send a DELETE on reconnect
      const pendingWithDelete = [...pending, id];
      set({ pendingSync: pendingWithDelete });
      await persistPending(pendingWithDelete);
    }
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
    set({ activeId: id, workspaces, history, layouts, restorable, lastFocusedTerminalPane });
    if (history !== s.history) void persistHistory(history);
    void persistCache(workspaces);
    void persistSessions(layouts, restorable);
    void persistActiveId(id);
  },

  deactivate: () => {
    set({ activeId: undefined });
    void persistActiveId(undefined);
  },

  addSession: (workspaceId, override) => addSessionOfKind(set, workspaceId, "agent", override),

  addTerminalSession: (workspaceId) => addSessionOfKind(set, workspaceId, "terminal"),

  addWatchSession: (workspaceId, watchSessionId) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session: Session = { ...makeSession("watch"), watchSessionId };
      const root: PaneNode = splitOrSeed(layout, layout.activeSessionId, "vertical", session);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      const lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, session);
      return { workspaces: nextWorkspaces, layouts: nextLayouts, lastFocusedTerminalPane };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
  },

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

  splitPane: (workspaceId, sessionId, direction, kind) => {
    let nextLayouts: Record<string, WorkspaceLayout> | undefined;
    let nextWorkspaces: Workspace[] | undefined;
    set((s) => {
      const layout = s.layouts[workspaceId];
      if (!layout) return s;
      const session = makeSession(kind);
      const root: PaneNode = splitOrSeed(layout, sessionId, direction, session);
      nextWorkspaces = s.workspaces.map((w) =>
        w.id === workspaceId ? { ...w, sessionCount: sessionCountOf(root) } : w,
      );
      nextLayouts = { ...s.layouts, [workspaceId]: { root, activeSessionId: session.sessionId } };
      const lastFocusedTerminalPane = trackTerminalFocus(s.lastFocusedTerminalPane, workspaceId, session);
      return { workspaces: nextWorkspaces, layouts: nextLayouts, lastFocusedTerminalPane };
    });
    if (nextWorkspaces) void persistCache(nextWorkspaces);
    if (nextLayouts) void persistSessions(nextLayouts, get().restorable);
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
      return {
        layouts: { ...s.layouts, [workspaceId]: { ...layout, activeSessionId: sessionId } },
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
      const isNonActive = s.activeId !== workspaceId;
      const nextStatus = reduceStatus(existing.status, event, existing.kind);
      const unread = isNonActive && nextStatus === "done" ? true : existing.unread;
      if (nextStatus === existing.status && unread === existing.unread) return s;
      const root = replaceSession(layout.root, sessionId, (sess) => ({ ...sess, status: nextStatus, unread }));
      if (root === layout.root) return s;
      return { layouts: { ...s.layouts, [workspaceId]: { ...layout, root } } };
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

  focusNextBlockedSession: () => {
    const { workspaces, layouts, activeId } = get();
    const blocked = workspaces.flatMap((ws) => {
      const layout = layouts[ws.id];
      if (!layout) return [];
      return collectLeaves(layout.root)
        .filter((l) => l.session.status === "blocked")
        .map((l) => ({ workspaceId: ws.id, sessionId: l.session.sessionId }));
    });
    if (blocked.length === 0) return;
    const currentIdx = blocked.findIndex(
      (b) => b.workspaceId === activeId && b.sessionId === layouts[activeId ?? ""]?.activeSessionId,
    );
    const next = blocked[(currentIdx + 1) % blocked.length];
    get().open(next.workspaceId);
    get().focusSession(next.workspaceId, next.sessionId);
  },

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
