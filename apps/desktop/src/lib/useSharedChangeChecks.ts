import { useEffect } from "react";
import { forEachChangedSession } from "@/lib/notifications";
import { agentPairs, liveAgentWorkspaces } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { useWorkspaces } from "@/store/workspaces";
import type { Session } from "@/lib/workspaceTypes";

const isInTurn = (session: Session) => session.status === "working" || session.status === "blocked";

/** Checks the pairs of a workspace for shared files each time one of its agents finishes a turn. */
export function useSharedChangeChecks() {
  useEffect(
    () =>
      useWorkspaces.subscribe((s) => s.layouts, (layouts, prevLayouts) => {
        const finished = new Set<string>();
        forEachChangedSession(prevLayouts, layouts, (workspaceId, session, prevSession) => {
          if (session.kind !== "agent" || !prevSession || !isInTurn(prevSession)) return;
          if (session.status === "done" || session.status === "idle") finished.add(workspaceId);
        });
        if (finished.size === 0) return;
        const pairs = agentPairs(liveAgentWorkspaces(useWorkspaces.getState().workspaces, layouts));
        useSharedChanges
          .getState()
          .check(pairs.filter(({ left, right }) => finished.has(left.id) || finished.has(right.id)).map((pair) => pair.folders));
      }),
    [],
  );
}
