import { useWorkspaces, type Workspace, type WorkspaceLayout } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";
import type { WorkspaceGitSummary } from "@/store/workspaceGitSummary";
import { sumDiffStats, type DiffStat } from "@/lib/gitDiff";
import { machineLabel } from "@/lib/liveSessions";
import { collectLeaves } from "@/lib/paneTree";
import { sessionLabel } from "@/lib/sessionLabel";
import { collectBlueprintLeaves, type RestorableLayout } from "@/lib/sessionRestore";
import { workspaceRoots } from "@/lib/workspaceRoots";

export type FinishedSession = {
  workspaceId: string;
  scrollbackId: string;
  sessionName: string;
  workspaceName: string;
  projectName?: string;
  host?: string;
  machine: string;
  finishedAt: number;
  // The pane was focused since, which does not count as a review.
  seen: boolean;
  // The workspace's roots, the one its panel shows first.
  folders: string[];
  // The other agents in the same folders: a diff cannot tell whose changes it holds.
  sharedWith: string[];
  // The other agents whose check runs in the same folder, so with the same result.
  checkSharedWith: string[];
};

type AgentPane = Pick<Session, "kind" | "name" | "scrollbackId" | "finishedAt"> & { status?: Session["status"] };

/** An agent that needs you belongs to Live, even with an earlier turn left to review. */
export function isToReview(pane: AgentPane): boolean {
  return pane.kind === "agent" && pane.finishedAt !== undefined && pane.status !== "blocked";
}

type FinishedSources = {
  workspaces: Workspace[];
  layouts: Record<string, WorkspaceLayout>;
  // Workspaces not opened since the app started: their panes are only here.
  restorable: Record<string, RestorableLayout>;
  projectNameById: Map<string, string>;
  activeRoots: Record<string, string>;
};

export function collectFinishedSessions(sources: FinishedSources): FinishedSession[] {
  const { workspaces, layouts, restorable, projectNameById, activeRoots } = sources;
  const agents = workspaces.flatMap((workspace) => {
    const blueprint = restorable[workspace.id];
    const panes: AgentPane[] = blueprint
      ? collectBlueprintLeaves(blueprint.root)
      : collectLeaves(layouts[workspace.id]?.root ?? null).map((leaf) => leaf.session);
    const roots = workspaceRoots(workspace);
    return panes.flatMap((pane, index) =>
      pane.kind === "agent" ? [{ workspace, pane, roots, name: sessionLabel(pane, index) }] : [],
    );
  });

  type Agent = (typeof agents)[number];
  const othersNamed = (agent: Agent, isShared: (other: Agent) => boolean) =>
    agents
      .filter(
        (other) =>
          other !== agent &&
          other.pane.status !== "exited" &&
          other.workspace.remoteHost === agent.workspace.remoteHost &&
          isShared(other),
      )
      .map((other) => other.name);

  return agents
    .flatMap((agent): FinishedSession[] => {
      const { workspace, pane, roots, name } = agent;
      if (!isToReview(pane) || pane.finishedAt === undefined || !pane.scrollbackId) return [];
      const activeRoot = activeRoots[workspace.id];
      return [{
        workspaceId: workspace.id,
        scrollbackId: pane.scrollbackId,
        sessionName: name,
        workspaceName: workspace.name,
        projectName: projectNameById.get(workspace.projectId),
        host: workspace.remoteHost,
        machine: machineLabel(workspace.remoteHost),
        finishedAt: pane.finishedAt,
        seen: pane.status === "idle",
        folders: roots.includes(activeRoot) ? [activeRoot, ...roots.filter((root) => root !== activeRoot)] : roots,
        sharedWith: othersNamed(agent, (other) => other.roots.some((root) => roots.includes(root))),
        checkSharedWith: othersNamed(agent, (other) => other.workspace.folder === workspace.folder),
      }];
    })
    .sort((a, b) => b.finishedAt - a.finishedAt);
}

/** "shared with a and 2 more", or undefined when it is not. */
export function sharedWithText(names: string[]): string | undefined {
  if (names.length === 0) return undefined;
  return `shared with ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}`;
}

export type FolderRead = { key: string; host?: string; folder: string; finishedAt: number };

function folderKey(host: string | undefined, folder: string): string {
  return `${host ?? ""}|${folder}`;
}

/** One read per folder, however many agents finished in it. `finishedAt` is the latest of them. */
export function foldersToRead(sessions: FinishedSession[]): FolderRead[] {
  const byKey = new Map<string, FolderRead>();
  for (const { host, folders, finishedAt } of sessions) {
    for (const folder of folders) {
      const key = folderKey(host, folder);
      const latest = Math.max(finishedAt, byKey.get(key)?.finishedAt ?? 0);
      byKey.set(key, { key, host, folder, finishedAt: latest });
    }
  }
  return [...byKey.values()];
}

export type FolderChanges =
  | { status: "reading" }
  | { status: "failed" }
  | { status: "ready"; summary: WorkspaceGitSummary };

export type SessionChanges =
  | { status: "reading" }
  | { status: "failed" }
  // `root` is the folder to review, undefined when nothing changed in any.
  | ({ status: "ready"; files: number; root?: string } & DiffStat);

export function sessionChanges(session: FinishedSession, byFolder: Record<string, FolderChanges>): SessionChanges {
  const summaries: { folder: string; summary: WorkspaceGitSummary }[] = [];
  let reading = false;
  for (const folder of session.folders) {
    const changes = byFolder[folderKey(session.host, folder)];
    if (changes?.status === "failed") return { status: "failed" };
    if (changes?.status === "ready") summaries.push({ folder, summary: changes.summary });
    else reading = true;
  }
  if (reading) return { status: "reading" };
  return {
    status: "ready",
    files: summaries.reduce((n, { summary }) => n + summary.files, 0),
    root: summaries.find(({ summary }) => summary.files > 0)?.folder,
    ...sumDiffStats(summaries.map(({ summary }) => summary)),
  };
}

/** Takes a finished agent off the list and opens its workspace if it was not yet.
 * Returns its session id, which only exists once the workspace is open. */
export function takeFinishedSession({ workspaceId, scrollbackId }: FinishedSession): string | undefined {
  const { restorable, open, clearFinished } = useWorkspaces.getState();
  clearFinished([{ workspaceId, scrollbackId }]);
  if (restorable[workspaceId]) open(workspaceId);
  return collectLeaves(useWorkspaces.getState().layouts[workspaceId]?.root ?? null).find(
    (leaf) => leaf.session.scrollbackId === scrollbackId,
  )?.session.sessionId;
}
