import type { DiffStat } from "@/lib/gitDiff";

export type AttentionQueueItem = {
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  projectName?: string;
  host?: string;
  agentLabel?: string;
  sessionName: string;
  waitingMs: number;
  /** The prompt on screen now. Absent when nobody has read it (see docs/architecture.md). */
  promptId?: string;
  /** Whether every part of that prompt was read. */
  complete?: boolean;
  tool?: string;
  command?: string;
  summary: string;
  detail?: string;
  options?: string[];
  branch?: string;
  diff?: DiffStat & { files: number };
  contextPercent?: number;
  cost?: string;
  transcript?: string[];
  files?: (DiffStat & { status: string; path: string })[];
  flagged?: boolean;
  muted?: boolean;
};

export type AttentionQueueStats = {
  blocked?: number;
  machines?: number;
  approvedToday?: number;
  snoozed?: number;
};

export type AttentionQueueFilter = "all" | "bash" | "edit" | "review";
export type AttentionCategory = Exclude<AttentionQueueFilter, "all"> | "other";

/** Compact age label for the queue rail ("6m", "2h", "3d"). Anything under a
 * minute reads as "<1m" rather than a noisy second count. */
export function formatWaiting(ms: number): string {
  if (ms < 60_000) return "<1m";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** Wraps around the ends so `j` on the last row lands back on the top one. */
export function nextIndex(current: number, length: number, delta: number): number {
  if (length <= 0) return 0;
  const start = Number.isFinite(current) ? Math.trunc(current) : 0;
  return (((start + delta) % length) + length) % length;
}

export type AttentionSelection = Pick<AttentionQueueItem, "workspaceId" | "sessionId"> & { index: number };

/** Follows the selected session as the queue changes. Once it leaves, the selection
 * stays at its place in the list. */
export function selectedAttentionIndex(items: readonly AttentionQueueItem[], selection: AttentionSelection | null): number {
  if (!selection) return 0;
  const index = items.findIndex((i) => i.workspaceId === selection.workspaceId && i.sessionId === selection.sessionId);
  return index >= 0 ? index : Math.max(0, Math.min(selection.index, items.length - 1));
}

/** Selects the item at `index`. Returns `current` itself when nothing changes. */
export function selectAttentionAt(
  items: readonly AttentionQueueItem[],
  index: number,
  current: AttentionSelection | null,
): AttentionSelection | null {
  const item = items[index];
  if (!item) return null;
  const { workspaceId, sessionId } = item;
  const unchanged = current?.workspaceId === workspaceId && current.sessionId === sessionId && current.index === index;
  return unchanged ? current : { workspaceId, sessionId, index };
}

/** Longest-waiting first. Returns a new array; never mutates the caller's. */
export function sortAttentionItems(items: readonly AttentionQueueItem[]): AttentionQueueItem[] {
  return [...items].sort((a, b) => b.waitingMs - a.waitingMs);
}

export function attentionCategory(item: AttentionQueueItem): AttentionCategory {
  const tool = item.tool?.toLowerCase() ?? "";
  if (tool.includes("bash") || tool.includes("shell") || tool.includes("command")) return "bash";
  if (tool.includes("edit") || tool.includes("write") || tool.includes("patch")) return "edit";
  if (tool.includes("review") || tool.includes("diff")) return "review";
  return "other";
}

export function matchesAttentionFilter(item: AttentionQueueItem, filter: AttentionQueueFilter): boolean {
  return filter === "all" || attentionCategory(item) === filter;
}
