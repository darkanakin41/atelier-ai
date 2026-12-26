import type { Workspace, WorkspaceLayout } from "@/store/workspaces";
import type { Session, SessionAttention } from "@/lib/workspaceTypes";
import { countByStatus, type BackgroundSource, type SessionStatus } from "@/lib/sessionStatus";
import { agentLabel } from "@/lib/agents";
import { NEEDS_YOU, blockedSessionLabel } from "@/lib/blockedSessionLabel";
import { collectLeaves } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { sessionAgentId } from "@/lib/sessionAgent";
import { findProfile, hostKeyFor, type ClaudeProfile } from "@/lib/claudeProfiles";
import { fmtSessionCost, statsSessionId, summarizeSessionStats, type SessionStats } from "@/lib/sessionStats";
import { fmtTokens } from "@/lib/usage";

export type LiveStatus = Exclude<SessionStatus, "exited">;

export const LIVE_STATUS_LABEL: Record<LiveStatus, string> = {
  blocked: NEEDS_YOU,
  working: "Working",
  done: "Done",
  idle: "Idle",
};

export const LIVE_STATUS_TEXT_CLASS: Record<LiveStatus, string> = {
  blocked: "text-signal-amber",
  working: "text-pulse",
  done: "text-sky",
  idle: "text-subtle-foreground",
};

export const LOCAL_MACHINE = "This machine";

// Above this many sessions, idle ones fold behind a "Show N idle sessions" row.
export const IDLE_FOLD_THRESHOLD = 12;

const STATUS_ORDER: Record<LiveStatus, number> = { blocked: 0, working: 1, done: 2, idle: 3 };

export function machineLabel(host?: string): string {
  return host ?? LOCAL_MACHINE;
}

export function accountWindowKey(host: string | undefined, configDir: string | undefined): string {
  return `${hostKeyFor(host)}|${configDir ?? ""}`;
}

export type LiveSessionTarget = {
  workspace: Workspace;
  session: Session & { status: LiveStatus };
  index: number;
};

function isLiveAgent(session: Session): session is Session & { status: LiveStatus } {
  return session.kind === "agent" && session.status !== "exited";
}

// Every agent session still running, in workspace and pane order.
export function collectLiveSessionTargets(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
): LiveSessionTarget[] {
  return workspaces.flatMap((workspace) =>
    collectLeaves(layouts[workspace.id]?.root ?? null).flatMap((leaf, index) =>
      isLiveAgent(leaf.session) ? [{ workspace, session: leaf.session, index }] : [],
    ),
  );
}

export function hasLiveAgentSession(workspaceId: string, layouts: Record<string, WorkspaceLayout>): boolean {
  return collectLeaves(layouts[workspaceId]?.root ?? null).some((leaf) => isLiveAgent(leaf.session));
}

// Folds into one string per workspace every field that Home (Dashboard) and the
// command palette read from the pane tree through useLiveLayouts, so that they
// re-render on those changes and not on every liveCwd or shellReady tick. A new
// field that either reads must be added here.
export function liveSessionSignatures(layouts: Record<string, WorkspaceLayout>): Record<string, string> {
  const signatures: Record<string, string> = {};
  for (const [workspaceId, layout] of Object.entries(layouts)) {
    signatures[workspaceId] = collectLeaves(layout.root)
      .map(({ session: s }) =>
        [
          s.sessionId,
          s.kind,
          s.status,
          s.exitCode ?? "",
          s.name ?? "",
          s.agentId ?? "",
          s.attention?.id ?? "",
          s.attention?.capturedAt ?? "",
          s.attention?.complete ? "c" : "",
          (s.backgroundActivity ?? []).join("+"),
          s.scheduled ? "s" : "",
          s.launchOptions?.accountId ?? "",
          s.claudeSessionId ?? "",
          s.scrollbackId ?? "",
          s.finishedAt ?? "",
        ].join(":"),
      )
      .join(",");
  }
  return signatures;
}

function configDirOf(target: LiveSessionTarget, profilesByHost: Record<string, ClaudeProfile[]>): string | undefined {
  const profiles = profilesByHost[hostKeyFor(target.workspace.remoteHost)] ?? [];
  return findProfile(profiles, target.session.launchOptions?.accountId)?.configDir;
}

export type StatsTarget = { statsId: string; host?: string; configDir?: string; working: boolean };

export function statsTargetsOf(
  targets: LiveSessionTarget[],
  profilesByHost: Record<string, ClaudeProfile[]>,
): StatsTarget[] {
  return targets.flatMap((target) => {
    const statsId = statsSessionId(target.session, sessionAgentId(target.session, target.workspace.agentId));
    if (!statsId) return [];
    return [{
      statsId,
      host: target.workspace.remoteHost,
      configDir: configDirOf(target, profilesByHost),
      working: target.session.status === "working",
    }];
  });
}

export type AccountTarget = { key: string; host?: string; configDir?: string };

// The distinct Claude logins behind the live sessions: each has its own 5-hour window.
export function accountTargetsOf(
  targets: LiveSessionTarget[],
  profilesByHost: Record<string, ClaudeProfile[]>,
): AccountTarget[] {
  const byKey = new Map<string, AccountTarget>();
  for (const target of targets) {
    if (sessionAgentId(target.session, target.workspace.agentId) !== "claude") continue;
    const host = target.workspace.remoteHost;
    const configDir = configDirOf(target, profilesByHost);
    const key = accountWindowKey(host, configDir);
    if (!byKey.has(key)) byKey.set(key, { key, host, configDir });
  }
  return [...byKey.values()];
}

export type LiveSessionUsage =
  | { kind: "unsupported"; agentLabel: string }
  | { kind: "pending" }
  | { kind: "known"; cost: string; tokens: string; contextPct: number | null; windowPct: number | null };

export type LiveSession = {
  key: string;
  workspaceId: string;
  sessionId: string;
  status: LiveStatus;
  sessionName: string;
  workspaceName: string;
  projectName: string;
  machine: string;
  agentLabel: string;
  accountLabel: string;
  attention?: SessionAttention;
  waitingMs: number | null;
  turnMs: number | null;
  lastTurnMs: number | null;
  runMs: number | null;
  usage: LiveSessionUsage;
  background: BackgroundSource[];
  scheduled: boolean;
};

type LiveSessionContext = {
  projectNameById: Map<string, string>;
  profilesByHost: Record<string, ClaudeProfile[]>;
  statsById: Record<string, SessionStats | null>;
  windowPctByAccount: Record<string, number | null>;
  now: number;
};

export function describeLiveSession(target: LiveSessionTarget, ctx: LiveSessionContext): LiveSession {
  const { workspace, session } = target;
  const agentId = sessionAgentId(session, workspace.agentId);
  const profiles = ctx.profilesByHost[hostKeyFor(workspace.remoteHost)] ?? [];
  const profile = findProfile(profiles, session.launchOptions?.accountId);
  const statsId = statsSessionId(session, agentId);
  const stats = statsId ? ctx.statsById[statsId] : undefined;
  const summary = stats ? summarizeSessionStats(stats, ctx.now, session.status === "working") : null;

  let usage: LiveSessionUsage;
  if (!statsId) usage = { kind: "unsupported", agentLabel: agentLabel(agentId) };
  else if (!summary) usage = { kind: "pending" };
  else {
    usage = {
      kind: "known",
      cost: fmtSessionCost(summary.cost),
      tokens: fmtTokens(summary.tokens),
      contextPct: summary.context ? Math.round(summary.context.pct) : null,
      windowPct: ctx.windowPctByAccount[accountWindowKey(workspace.remoteHost, profile?.configDir)] ?? null,
    };
  }

  return {
    key: `${workspace.id}:${session.sessionId}`,
    workspaceId: workspace.id,
    sessionId: session.sessionId,
    status: session.status,
    sessionName: sessionLabel(session, target.index),
    workspaceName: workspace.name,
    projectName: ctx.projectNameById.get(workspace.projectId) ?? "Unknown project",
    machine: machineLabel(workspace.remoteHost),
    agentLabel: agentLabel(agentId),
    accountLabel: profile?.label ?? "default",
    attention: session.status === "blocked" ? session.attention : undefined,
    waitingMs:
      session.status === "blocked" && session.attention ? Math.max(0, ctx.now - session.attention.capturedAt) : null,
    turnMs: summary?.currentTurnMs ?? null,
    lastTurnMs: summary?.lastTurnMs ?? null,
    runMs: summary?.elapsedMs ?? null,
    usage,
    background: session.backgroundActivity ?? [],
    scheduled: Boolean(session.scheduled),
  };
}

// Needs you (longest wait first), then Working, Done, Idle; ties keep their
// workspace and pane order.
export function sortLiveSessions(rows: LiveSession[]): LiveSession[] {
  return rows
    .map((row, position) => ({ row, position }))
    .sort((a, b) => {
      const byStatus = STATUS_ORDER[a.row.status] - STATUS_ORDER[b.row.status];
      if (byStatus !== 0) return byStatus;
      if (a.row.status === "blocked") {
        const byWait = (b.row.waitingMs ?? 0) - (a.row.waitingMs ?? 0);
        if (byWait !== 0) return byWait;
      }
      return a.position - b.position;
    })
    .map(({ row }) => row);
}

export type MachineCount = { machine: string; count: number };

// This machine first, then SSH hosts by name; machines with no session are left out.
export function countByMachine(rows: LiveSession[]): MachineCount[] {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.machine, (counts.get(row.machine) ?? 0) + 1);
  return [...counts.entries()]
    .map(([machine, count]) => ({ machine, count }))
    .sort((a, b) => {
      if (a.machine === LOCAL_MACHINE) return -1;
      if (b.machine === LOCAL_MACHINE) return 1;
      return a.machine.localeCompare(b.machine);
    });
}

export function filterByMachine(rows: LiveSession[], machine: string | null): LiveSession[] {
  return machine === null ? rows : rows.filter((row) => row.machine === machine);
}

export function foldIdleSessions(
  rows: LiveSession[],
  expanded: boolean,
  threshold = IDLE_FOLD_THRESHOLD,
): { visible: LiveSession[]; foldedIdle: number } {
  if (expanded || rows.length <= threshold) return { visible: rows, foldedIdle: 0 };
  const visible = rows.filter((row) => row.status !== "idle");
  return { visible, foldedIdle: rows.length - visible.length };
}

// "2 need you, 3 working, 1 to review, 4 idle": the title of Home.
export function liveStatusLine(rows: LiveSession[], toReview = 0): string {
  const parts = (Object.keys(LIVE_STATUS_LABEL) as LiveStatus[]).flatMap((status) => {
    const count = countByStatus(rows, status);
    const label = status === "blocked" ? blockedSessionLabel(count) : `${count} ${LIVE_STATUS_LABEL[status].toLowerCase()}`;
    return [
      ...(count > 0 ? [label] : []),
      ...(status === "working" && toReview > 0 ? [`${toReview} to review`] : []),
    ];
  });
  return parts.length > 0 ? parts.join(", ") : "Nothing running";
}

export function liveSessionsHeadline(rows: LiveSession[]): string {
  const sessions = `${rows.length} session${rows.length === 1 ? "" : "s"}`;
  if (rows.length === 0) return sessions;
  if (rows.every((row) => row.status === "idle")) return `${sessions} · all idle`;
  const machines = countByMachine(rows).length;
  return `${sessions} on ${machines} machine${machines === 1 ? "" : "s"}`;
}
