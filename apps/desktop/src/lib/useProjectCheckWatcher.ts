import { useEffect } from "react";
import { endsTurn, startsTurn } from "@/lib/agentTurns";
import { cancelAutomaticChecks, checkAfterTurn } from "@/lib/checkRuns";
import { forEachChangedSession } from "@/lib/notifications";
import { checkKey } from "@/lib/projectCheck";
import { workspaceRoots } from "@/lib/workspaceRoots";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects } from "@/store/projects";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

function folderKeys(workspaces: Workspace[]): Set<string> {
  return new Set(workspaces.flatMap((ws) => workspaceRoots(ws).map((folder) => checkKey({ host: ws.remoteHost, folder }))));
}

/** Starts and stops the automatic checks with the turns of the agents, and forgets the folders that no workspace has. */
export function useProjectCheckWatcher() {
  useEffect(
    () =>
      useWorkspaces.subscribe((s) => s.layouts, (layouts, prevLayouts) => {
        const started: Workspace[] = [];
        const ended: Workspace[] = [];
        forEachChangedSession(prevLayouts, layouts, (workspaceId, session, previous) => {
          const starts = startsTurn(session, previous);
          if (!starts && !endsTurn(session, previous)) return;
          const workspace = useWorkspaces.getState().workspaces.find((ws) => ws.id === workspaceId);
          if (workspace) (starts ? started : ended).push(workspace);
        });
        if (started.length > 0) {
          const busy = folderKeys(started);
          cancelAutomaticChecks((request) => busy.has(checkKey(request)), "agent");
        }
        for (const workspace of ended) void checkAfterTurn(workspace);
      }),
    [],
  );

  useEffect(
    () =>
      useProjects.subscribe(({ projects }, previous) => {
        if (projects === previous.projects) return;
        cancelAutomaticChecks(({ projectId, command }) => {
          const check = projects.find((p) => p.id === projectId)?.check;
          return !check?.automatic || check.command !== command;
        }, "dropped");
      }),
    [],
  );

  useEffect(
    () =>
      useWorkspaces.subscribe((s) => s.workspaces, (workspaces, previous) => {
        const kept = folderKeys(workspaces);
        const gone = new Set([...folderKeys(previous)].filter((key) => !kept.has(key)));
        if (gone.size > 0) useProjectChecks.getState().forget((key) => gone.has(key));
      }),
    [],
  );

  const loaded = useWorkspaces((s) => s.loaded);
  const resultsLoaded = useProjectChecks((s) => s.loaded);
  useEffect(() => {
    if (!loaded || !resultsLoaded) return;
    const known = folderKeys(useWorkspaces.getState().workspaces);
    useProjectChecks.getState().forget((key) => !known.has(key));
  }, [loaded, resultsLoaded]);
}
