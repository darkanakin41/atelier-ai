import type { SessionStatus } from "@/lib/sessionStatus";
import type { Workspace } from "@/store/workspaces";

// Needs-attention first: blocked > done > working > idle > exited.
const SORT_RANK: Record<SessionStatus, number> = {
  blocked: 0,
  done: 1,
  working: 2,
  idle: 3,
  exited: 4,
};

// Pinned workspaces sort to the top regardless of status or alphabetical order; within
// each pinned/unpinned tier, status needing attention comes first, then alphabetically by name.
export function sortWorkspaces(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
): Workspace[] {
  return [...workspaces].sort((a, b) => {
    const pinnedDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinnedDiff !== 0) return pinnedDiff;
    const rankDiff = SORT_RANK[statusOf(a)] - SORT_RANK[statusOf(b)];
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });
}

const ATTENTION_LABELS: Partial<Record<SessionStatus, string>> = {
  blocked: "blocked",
  working: "running",
  done: "done",
};

function attentionCounts(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
  blockedCountOf: (workspace: Workspace) => number,
): Partial<Record<SessionStatus, number>> {
  const counts: Partial<Record<SessionStatus, number>> = {};
  for (const ws of workspaces) {
    const status = statusOf(ws);
    if (!ATTENTION_LABELS[status]) continue;
    counts[status] = (counts[status] ?? 0) + (status === "blocked" ? blockedCountOf(ws) : 1);
  }
  return counts;
}

// Terse cross-workspace rollup, e.g. "2 blocked · 1 running". Idle/exited
// workspaces don't need attention so they're omitted. "blocked" sums actual
// blocked *session* counts (via blockedCountOf, the same tree-walk logic
// backing the header chip and WorkspaceRow's badge) rather than counting
// blocked workspaces, so this rollup can't disagree with those.
export function attentionSummary(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
  blockedCountOf: (workspace: Workspace) => number,
): string {
  const counts = attentionCounts(workspaces, statusOf, blockedCountOf);
  return (Object.keys(ATTENTION_LABELS) as SessionStatus[])
    .filter((status) => counts[status])
    .map((status) => `${counts[status]} ${ATTENTION_LABELS[status]}`)
    .join(" · ");
}

// Single number behind attentionSummary's string, for compact spaces (e.g.
// the collapsed sidebar rail) that can't fit the full "2 blocked · 1 running"
// text but still need a badge to hover/focus for the same rollup.
export function attentionTotal(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
  blockedCountOf: (workspace: Workspace) => number,
): number {
  const counts = attentionCounts(workspaces, statusOf, blockedCountOf);
  return Object.values(counts).reduce((sum, n) => sum + (n ?? 0), 0);
}
