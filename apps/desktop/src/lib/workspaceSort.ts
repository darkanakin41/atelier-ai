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

const ACTIVITY_LABELS: Partial<Record<SessionStatus, string>> = {
  working: "working",
  done: "done",
};

function activityCounts(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
): Partial<Record<SessionStatus, number>> {
  const counts: Partial<Record<SessionStatus, number>> = {};
  for (const ws of workspaces) {
    const status = statusOf(ws);
    if (ACTIVITY_LABELS[status]) counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

// Terse cross-workspace rollup, e.g. "2 working · 1 done". Blocked workspaces
// are left out: the header pill is the one global signal for those.
export function activitySummary(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
): string {
  const counts = activityCounts(workspaces, statusOf);
  return (Object.keys(ACTIVITY_LABELS) as SessionStatus[])
    .filter((status) => counts[status])
    .map((status) => `${counts[status]} ${ACTIVITY_LABELS[status]}`)
    .join(" · ");
}

// Single number behind activitySummary's string, for compact spaces (e.g.
// the collapsed sidebar rail) that can't fit the full text but still need a
// badge to hover/focus for the same rollup.
export function activityTotal(
  workspaces: Workspace[],
  statusOf: (workspace: Workspace) => SessionStatus,
): number {
  return Object.values(activityCounts(workspaces, statusOf)).reduce((sum, n) => sum + (n ?? 0), 0);
}
