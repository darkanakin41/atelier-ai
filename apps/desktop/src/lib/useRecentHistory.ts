import { useMemo } from "react";
import { toast } from "sonner";
import { useWorkspaces, findOrCreateProjectByFolder, type WorkspaceSnapshot } from "@/store/workspaces";
import { useProjects } from "@/store/projects";
import type { AgentId } from "@/lib/agents";

export type RecentHistoryEntry = {
  snapshot: WorkspaceSnapshot;
  exists: boolean;
  running: boolean;
  pinned?: boolean;
  onOpen: () => void;
  onDismiss: () => void;
};

type ReopenableSnapshot = { name: string; folder: string; agentId: AgentId; remoteHost?: string; projectId?: string };

// Recreates a deleted workspace from a history/ghost snapshot and returns its
// new id — shared by every place one of those can be reopened (Dashboard and
// ProjectScreen's Recent list here, CommandPalette's ghost rows separately).
// A snapshot's projectId can point at a project that's since been deleted
// (project removal doesn't prune history) — fall back to resolving one by
// folder rather than resurrecting into a dead project.
export async function reopenSnapshot(
  snap: ReopenableSnapshot,
  knownProjectIds: Set<string>,
  createWorkspace: (opts: { name: string; folder: string; agentId: AgentId; remoteHost?: string; projectId: string }) => Promise<string>,
): Promise<string> {
  const knownProjectId = snap.projectId && knownProjectIds.has(snap.projectId) ? snap.projectId : undefined;
  const projectId = knownProjectId ?? await findOrCreateProjectByFolder(snap.folder, snap.agentId, snap.remoteHost);
  return createWorkspace({ name: snap.name, folder: snap.folder, agentId: snap.agentId, remoteHost: snap.remoteHost, projectId });
}

// Shared by Dashboard (unfiltered, all projects) and ProjectScreen (filtered
// to one project) — both render the same recent-history list via RecentCard
// and need the same open-live-or-recreate-and-open behavior.
export function useRecentHistory(onOpenWorkspace: (id: string) => void, projectId?: string): RecentHistoryEntry[] {
  const allHistory = useWorkspaces((s) => s.history);
  const allWorkspaces = useWorkspaces((s) => s.workspaces);
  const layouts = useWorkspaces((s) => s.layouts);
  const createWorkspace = useWorkspaces((s) => s.create);
  const removeHistoryEntry = useWorkspaces((s) => s.removeHistoryEntry);
  const projects = useProjects((s) => s.projects);

  const history = useMemo(
    () => (projectId ? allHistory.filter((h) => h.projectId === projectId) : allHistory),
    [allHistory, projectId],
  );
  const workspaceById = useMemo(() => new Map(allWorkspaces.map((w) => [w.id, w])), [allWorkspaces]);
  const liveIds = useMemo(() => new Set(allWorkspaces.map((w) => w.id)), [allWorkspaces]);
  const knownProjectIds = useMemo(() => new Set(projects.map((p) => p.id)), [projects]);

  async function reopen(snap: WorkspaceSnapshot) {
    try {
      const id = await reopenSnapshot(snap, knownProjectIds, createWorkspace);
      onOpenWorkspace(id);
    } catch (err) {
      console.error("Could not reopen workspace from history", err);
      toast.error("Could not reopen that workspace");
    }
  }

  return history.map((snap) => {
    const exists = liveIds.has(snap.id);
    return {
      snapshot: snap,
      exists,
      running: !!layouts[snap.id],
      pinned: workspaceById.get(snap.id)?.pinned,
      onOpen: () => {
        if (exists) {
          onOpenWorkspace(snap.id);
          return;
        }
        void reopen(snap);
      },
      onDismiss: () => void removeHistoryEntry(snap.id),
    };
  });
}
