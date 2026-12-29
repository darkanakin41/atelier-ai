import type {
  PaneNode, Session, SplitDirection, WorkspaceLayout,
} from "@/lib/workspaceTypes";
import type { AgentId, LaunchOptions } from "@/lib/agents";
import { normalize } from "@/lib/paneSizes";
import { makeLeaf, collectLeaves } from "@/lib/paneTree";
import { isChatSession } from "@/lib/chat";

export type RestorableNode =
  | {
      type: "leaf";
      kind: Session["kind"];
      name?: string;
      flagged?: boolean;
      muted?: boolean;
      handoffNote?: string;
      finishedAt?: number;
      launchOptions?: LaunchOptions;
      agentId?: AgentId;
      claudeSessionId?: string;
      claudeSessionStarted?: boolean;
      agentSessionStarted?: boolean;
      scrollbackId?: string;
      // Only present for kind === "log" — see Session.logCommand. Unlike
      // scriptCommand (deliberately dropped before persisting, see
      // store/workspaces.ts's persistSessions), a log pane's invocation IS
      // persisted so it relaunches across an app restart.
      logCommand?: string;
      logArgs?: string[];
      logCwd?: string;
      // For a remote log pane, the raw invocation + folder (see
      // Session.logInvocation/logFolder) — lets a restored pane rebuild its
      // command fresh from current env instead of replaying logArgs, which
      // may have baked in env that's since changed or been deleted.
      logInvocation?: string;
      logFolder?: string;
    }
  | { type: "split"; direction: SplitDirection; sizes: number[]; children: RestorableNode[] };

type RestorableLeaf = Extract<RestorableNode, { type: "leaf" }>;

export type RestorableLayout = {
  root: RestorableNode | null;
  // Index into the in-order leaf list; -1 when there is no active session.
  activeIndex: number;
};

// Legacy (1.2.0) flat blueprint shape, kept only for migration.
type LegacyRestorableLayout = {
  sessions: { kind: Session["kind"]; name?: string }[];
  direction: SplitDirection;
  activeIndex: number;
  sizes?: number[];
};

function nodeToBlueprint(node: PaneNode): RestorableNode {
  if (node.type === "leaf") {
    return {
      type: "leaf",
      kind: node.session.kind,
      name: node.session.name,
      flagged: node.session.flagged,
      muted: node.session.muted,
      handoffNote: node.session.handoffNote,
      finishedAt: node.session.finishedAt,
      launchOptions: node.session.launchOptions,
      agentId: node.session.agentId,
      claudeSessionId: node.session.claudeSessionId,
      claudeSessionStarted: node.session.claudeSessionStarted,
      agentSessionStarted: node.session.agentSessionStarted,
      scrollbackId: node.session.scrollbackId,
      logCommand: node.session.logCommand,
      logArgs: node.session.logArgs,
      logCwd: node.session.logCwd,
      logInvocation: node.session.logInvocation,
      logFolder: node.session.logFolder,
    };
  }
  return {
    type: "split",
    direction: node.direction,
    sizes: node.sizes,
    children: node.children.map(nodeToBlueprint),
  };
}

export function toBlueprint(layout: WorkspaceLayout): RestorableLayout {
  const leaves = collectLeaves(layout.root);
  return {
    root: layout.root ? nodeToBlueprint(layout.root) : null,
    activeIndex: leaves.findIndex((l) => l.session.sessionId === layout.activeSessionId),
  };
}

function blueprintToNode(bp: RestorableNode): PaneNode {
  if (bp.type === "leaf") {
    return makeLeaf({
      sessionId: crypto.randomUUID(),
      kind: bp.kind,
      status: isChatSession(bp) ? "idle" : "working",
      name: bp.name,
      flagged: bp.flagged,
      muted: bp.muted,
      handoffNote: bp.handoffNote,
      finishedAt: bp.finishedAt,
      epoch: 0,
      launchOptions: bp.launchOptions,
      agentId: bp.agentId,
      // Older blueprints (saved before session-resume support was added) never
      // had a claudeSessionId — backfill one so this pane's next launch (and
      // every restart after it) actually gets a resumable Claude session.
      claudeSessionId: bp.claudeSessionId ?? (bp.kind === "agent" ? crypto.randomUUID() : undefined),
      claudeSessionStarted: bp.claudeSessionStarted,
      // No id to backfill (unlike claudeSessionId) — just carried through
      // verbatim, same as claudeSessionStarted.
      agentSessionStarted: bp.agentSessionStarted,
      // Carried over as-is (not regenerated) so a restored pane keeps reading
      // the same scrollback file it wrote before the restart. Blueprints saved
      // before this field existed get a fresh id — there's no prior file for it.
      scrollbackId: bp.scrollbackId ?? crypto.randomUUID(),
      logCommand: bp.logCommand,
      logArgs: bp.logArgs,
      logCwd: bp.logCwd,
      logInvocation: bp.logInvocation,
      logFolder: bp.logFolder,
    });
  }
  const children = bp.children.map(blueprintToNode);
  return {
    id: crypto.randomUUID(),
    type: "split",
    direction: bp.direction,
    children,
    sizes: normalize(bp.sizes, children.length),
  };
}

export function rehydrate(bp: RestorableLayout): { root: PaneNode | null; activeSessionId: string } {
  if (!bp.root) return { root: null, activeSessionId: "" };
  const root = blueprintToNode(bp.root);
  const leaves = collectLeaves(root);
  const i = bp.activeIndex;
  const activeSessionId = i >= 0 && i < leaves.length ? leaves[i].session.sessionId : "";
  return { root, activeSessionId };
}

export function collectBlueprintLeaves(node: RestorableNode | null): RestorableLeaf[] {
  if (!node) return [];
  return node.type === "leaf" ? [node] : node.children.flatMap(collectBlueprintLeaves);
}

export function clearBlueprintFinished(node: RestorableNode, scrollbackId: string): RestorableNode {
  if (node.type === "split") {
    return { ...node, children: node.children.map((c) => clearBlueprintFinished(c, scrollbackId)) };
  }
  return node.scrollbackId === scrollbackId ? { ...node, finishedAt: undefined } : node;
}

export function scrollbackIdsOf(bp: RestorableLayout): string[] {
  return collectBlueprintLeaves(bp.root).flatMap((leaf) => leaf.scrollbackId ?? []);
}

function isLegacy(bp: unknown): bp is LegacyRestorableLayout {
  return !!bp && typeof bp === "object" && Array.isArray((bp as { sessions?: unknown }).sessions);
}

// Accept either a current tree blueprint or a legacy flat one and always return a tree blueprint.
export function migrateBlueprint(bp: RestorableLayout | LegacyRestorableLayout): RestorableLayout {
  if (!isLegacy(bp)) return bp;
  const { sessions, direction, activeIndex, sizes } = bp;
  if (sessions.length === 0) return { root: null, activeIndex: -1 };
  const leaves: RestorableNode[] = sessions.map((s) => ({ type: "leaf", kind: s.kind, name: s.name }));
  if (leaves.length === 1) return { root: leaves[0], activeIndex };
  return {
    root: { type: "split", direction, sizes: normalize(sizes, leaves.length), children: leaves },
    activeIndex,
  };
}

function assignNodeAgents(node: RestorableNode, agentId: AgentId): RestorableNode {
  if (node.type === "split") return { ...node, children: node.children.map((c) => assignNodeAgents(c, agentId)) };
  if (node.kind !== "agent" || node.agentId) return node;
  return { ...node, agentId };
}

// Blueprints saved before per-pane agents carry no agentId: their agent panes
// ran the workspace's agent, so they inherit it. Runs at load, before the
// workspace's default can change and re-route them.
export function assignPaneAgents(bp: RestorableLayout, agentId: AgentId): RestorableLayout {
  if (!bp.root) return bp;
  return { ...bp, root: assignNodeAgents(bp.root, agentId) };
}
