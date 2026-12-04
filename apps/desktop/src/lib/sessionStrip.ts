export type SessionStripItem = {
  sessionId: string;
  label: string;
  kind: "agent" | "terminal" | "script" | "file" | "log";
  status: "working" | "blocked" | "done" | "idle" | "exited";
  agentLabel?: string;
  contextPercent?: number;
  cost?: string;
  unread?: boolean;
  flagged?: boolean;
};

// Wrapping index for Left/Right navigation across the strip. Out-of-range
// inputs are normalized first so a stale index (e.g. after a session closes)
// still lands on a real item instead of returning NaN.
export function nextSessionIndex(current: number, length: number, delta: number): number {
  if (length <= 0) return 0;
  const size = Math.trunc(length);
  const base = Number.isFinite(current) ? Math.min(Math.max(Math.trunc(current), 0), size - 1) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return ((base + step) % size + size) % size;
}

// One compact secondary string per tab: an agent's context fill wins (it's the
// number people scan for), then cost, then the plain kind for non-agents.
export function sessionStripMeta(
  item: Pick<SessionStripItem, "kind" | "contextPercent" | "cost">,
): string {
  if (item.kind === "agent" && item.contextPercent !== undefined && item.contextPercent !== null) {
    return `${Math.round(item.contextPercent)}%`;
  }
  if (item.cost) return item.cost;
  return item.kind;
}
