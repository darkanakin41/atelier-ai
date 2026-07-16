import { collectLeaves } from "@/lib/paneTree";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

export type WorkspaceRef = { id: string };

// Maps a Claude session's UUID (the same id a transcript file is named
// after) to the managed account that was active when Atelier launched it —
// the only attribution source honest under the swap-on-launch model (see
// docs/superpowers/specs/2026-07-16-claude-account-switch-design.md).
// Only covers currently-open workspaces; sessions launched outside Atelier,
// before this feature existed, or without an account selected, are absent
// and fall back to "Unattributed" wherever this map is consulted.
export function sessionAccountMap(
  workspaces: WorkspaceRef[],
  layouts: Record<string, WorkspaceLayout>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const ws of workspaces) {
    const root = layouts[ws.id]?.root ?? null;
    for (const leaf of collectLeaves(root)) {
      const { claudeSessionId, accountId } = leaf.session;
      if (claudeSessionId && accountId) map[claudeSessionId] = accountId;
    }
  }
  return map;
}
