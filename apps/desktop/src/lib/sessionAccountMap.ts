import { sessionAttributeMap } from "@/lib/sessionAttributeMap";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

export type WorkspaceRef = { id: string };

// Maps a Claude session's UUID (the same id a transcript file is named
// after) to the Claude account (ClaudeProfile id) the pane launches with.
// Only covers currently-open workspaces; sessions launched outside Atelier, or
// on the host default account, are absent and fall back to the machine's own
// login wherever this map is consulted.
export function sessionAccountMap(
  workspaces: WorkspaceRef[],
  layouts: Record<string, WorkspaceLayout>,
): Record<string, string> {
  return sessionAttributeMap(workspaces, layouts, (session) => session.launchOptions?.accountId || undefined);
}
