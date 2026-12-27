import { useCallback, useState } from "react";
import { parseError } from "@/lib/error";
import { cleanUpPlan, cleanUpWorktree, type CleanUpPart, type CleanUpPlan, type FinishState } from "@/lib/finishWorktree";
import { closePanesInWorktree, dropClosedPanes, forgetWorktree, hasBusyAgent, panesInWorktree, type WorktreePlace } from "@/lib/worktreeWorkspaces";
import { useWorkspaces } from "@/store/workspaces";

export type CleanUpProgress = {
  plan: CleanUpPlan;
  done: CleanUpPart[];
  left: CleanUpPart[];
  /** Why it stopped. Null once nothing is left. */
  message: string | null;
};

function assertNoBusyAgent(place: WorktreePlace) {
  const { workspaces, layouts } = useWorkspaces.getState();
  if (hasBusyAgent(place, workspaces, layouts)) {
    throw new Error("Nothing was deleted: an agent in this folder works or needs you.");
  }
}

/** Deletes what was confirmed, and keeps what is left of it so that only that is tried again. */
export function useCleanUp(place: WorktreePlace) {
  const [progress, setProgress] = useState<CleanUpProgress | null>(null);
  const [running, setRunning] = useState(false);
  /** Set when nothing was deleted. */
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (plan: CleanUpPlan, before: CleanUpPart[]): Promise<CleanUpProgress | null> => {
      const { remoteHost } = place;
      const removesFolder = plan.parts.includes("folder");
      setRunning(true);
      setError(null);
      let closed: ReturnType<typeof panesInWorktree> = [];
      const failWith = (message: string) =>
        setError(closed.length > 0 ? `${message} The panes in this folder were closed. You can reopen them.` : message);
      try {
        // Every check first, as closing the panes cannot be undone in full.
        if (removesFolder) assertNoBusyAgent(place);
        await cleanUpWorktree(plan, remoteHost, true);
        if (removesFolder) {
          assertNoBusyAgent(place);
          const { workspaces, layouts } = useWorkspaces.getState();
          closed = panesInWorktree(place, workspaces, layouts);
          // An open terminal keeps Windows from removing its folder.
          closePanesInWorktree(place);
        }
        const result = await cleanUpWorktree(plan, remoteHost, false);
        if (result.done.includes("folder")) {
          dropClosedPanes(closed);
          await forgetWorktree(place);
        }
        const left = plan.parts.filter((part) => !result.done.includes(part));
        const next = { plan, done: [...before, ...result.done], left, message: result.failed?.message ?? null };
        if (next.done.length > 0) setProgress(next);
        else if (result.failed) failWith(result.failed.message);
        return next;
      } catch (e) {
        failWith(parseError(e));
        return null;
      } finally {
        setRunning(false);
      }
    },
    [place],
  );

  const start = useCallback((state: FinishState, parts: CleanUpPart[]) => run(cleanUpPlan(state, parts), []), [run]);
  const retry = useCallback(
    async () => (progress ? run({ ...progress.plan, parts: progress.left }, progress.done) : null),
    [progress, run],
  );

  return { progress, running, error, start, retry };
}
