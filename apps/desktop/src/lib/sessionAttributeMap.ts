import { collectLeaves } from "@/lib/paneTree";
import type { Session, WorkspaceLayout } from "@/lib/workspaceTypes";

// Shared traversal for per-session attribution maps: iterate open workspaces,
// walk each layout's leaves, and build a Record keyed by claudeSessionId. A
// leaf is skipped when it has no claudeSessionId or when `resolve` returns
// undefined, so sessions absent from the result fall back to "Unattributed"
// wherever the map is consulted.
export function sessionAttributeMap<T = string>(
  workspaces: { id: string; name?: string }[],
  layouts: Record<string, WorkspaceLayout>,
  resolve: (session: Session, ws: { id: string; name?: string }) => T | undefined,
): Record<string, T> {
  const map: Record<string, T> = {};
  for (const ws of workspaces) {
    const root = layouts[ws.id]?.root ?? null;
    for (const leaf of collectLeaves(root)) {
      const { claudeSessionId } = leaf.session;
      if (!claudeSessionId) continue;
      const value = resolve(leaf.session, ws);
      if (value !== undefined) map[claudeSessionId] = value;
    }
  }
  return map;
}
