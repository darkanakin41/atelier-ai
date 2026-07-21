import { sessionAttributeMap } from "@/lib/sessionAttributeMap";
import type { WorkspaceLayout } from "@/lib/workspaceTypes";

export type WorkspaceRef = { id: string; name: string };

// Maps a Claude session's UUID (the same id a transcript file is named
// after) to the workspace it was launched from. Only covers currently-open
// workspaces; sessions launched outside Atelier, or whose workspace has
// since been deleted, are absent and fall back to "Unattributed" wherever
// this map is consulted.
export function sessionWorkspaceMap(
  workspaces: WorkspaceRef[],
  layouts: Record<string, WorkspaceLayout>,
): Record<string, string> {
  return sessionAttributeMap(workspaces, layouts, (_session, ws) => ws.name);
}
