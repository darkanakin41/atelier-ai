import { collectLeaves } from "@/lib/paneTree";
import { sessionKindLabel } from "@/lib/sessionKindIcon";
import { sessionLabel } from "@/lib/sessionLabel";
import type { SessionStatus } from "@/lib/sessionStatus";
import type { Session } from "@/lib/workspaceTypes";
import type { SessionMruEntry } from "@/store/sessionMru";
import type { Workspace, WorkspaceLayout } from "@/store/workspaces";

export type CommandPaletteSession = {
  workspaceId: string;
  sessionId: string;
  workspaceName: string;
  sessionKind: Session["kind"];
  sessionName?: string;
  // Lets an unnamed session, shown as SHELL or #01, be found by what it is.
  searchAlias?: string;
  // Undefined when the session has no pane (a workspace not opened yet, a
  // closed session): only its recorded MRU entry exists.
  status?: SessionStatus;
  exitCode?: number;
  // Undefined for a session that was never focused.
  timestamp?: number;
};

/** Every session that has a pane, then the recorded ones that do not. */
export function commandPaletteSessions(
  workspaces: Workspace[],
  layouts: Record<string, WorkspaceLayout>,
  mruEntries: SessionMruEntry[],
): CommandPaletteSession[] {
  const focusedAt = new Map(mruEntries.map((entry) => [entry.sessionId, entry.timestamp]));
  const live = workspaces.flatMap((workspace) =>
    collectLeaves(layouts[workspace.id]?.root ?? null).map(({ session }, index) => ({
      workspaceId: workspace.id,
      sessionId: session.sessionId,
      workspaceName: workspace.name,
      sessionKind: session.kind,
      sessionName: sessionLabel(session, index),
      searchAlias: session.name ? undefined : sessionKindLabel(session.kind),
      status: session.status,
      exitCode: session.exitCode,
      timestamp: focusedAt.get(session.sessionId),
    })),
  );
  const liveIds = new Set(live.map((session) => session.sessionId));
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
  const recorded = mruEntries.filter((entry) => workspaceIds.has(entry.workspaceId) && !liveIds.has(entry.sessionId));
  return [...live, ...recorded];
}
