/** How many workspaces keep their terminals mounted, the active one included.
 * A pane with a full scrollback takes about 17 MB. */
export const LIVE_WORKSPACE_LIMIT = 3;

/** Moves `activeId` to the front and drops the oldest ids beyond the limit. */
export function touchRecentWorkspace(recent: string[], activeId: string): string[] {
  if (recent[0] === activeId) return recent;
  return [activeId, ...recent.filter((id) => id !== activeId)].slice(0, LIVE_WORKSPACE_LIMIT);
}
