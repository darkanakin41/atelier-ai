import {
  checkKey,
  checkRequestFor,
  checkVerdictText,
  describeCheckResult,
  findCheckRun,
  isOutOfDate,
  isVerdict,
  needsAutomaticCheck,
  readWorkState,
  type CheckRequest,
  type CheckResult,
} from "@/lib/projectCheck";
import { readGitStatus } from "@/lib/gitRepoInfo";
import { HOST_READ_TIMEOUT_MS, queueHostRead } from "@/lib/hostReads";
import { withTimeout } from "@/lib/withTimeout";
import { useAnnouncer } from "@/store/announcer";
import { useProjectChecks } from "@/store/projectChecks";
import { useProjects } from "@/store/projects";
import type { Workspace } from "@/store/workspaces";

export async function runCheckByHand(request: CheckRequest): Promise<void> {
  const result = await useProjectChecks.getState().request(request, false);
  if (!result || result.result === "stopped") return;
  const outOfDate = isOutOfDate(result, useProjectChecks.getState().workStates[checkKey(request)]);
  useAnnouncer.getState().announce(`${describeCheckResult(result, outOfDate, request.host).label}: ${request.command}`);
}

async function hasUncommittedChanges({ host, folder }: CheckRequest): Promise<boolean> {
  const read = () => readGitStatus(folder, host);
  const status = await (host ? queueHostRead(host, read) : withTimeout(read(), HOST_READ_TIMEOUT_MS));
  return Object.keys(status).length > 0;
}

type EndedTurn = {
  request: CheckRequest;
  verdict: Promise<string | undefined>;
  /** Whether the files are still to be read, so that another turn that ends now can share it. */
  isUnread: boolean;
  letGo: () => void;
};
const endedTurns = new Set<EndedTurn>();

const verdictNow = (key: string, result: CheckResult) => checkVerdictText(result, isOutOfDate(result, useProjectChecks.getState().workStates[key]));

/**
 * Checks the folder of an agent that ended its turn, when its project has that on. Null when it does not.
 * Settles with the text to notify, or undefined without a verdict.
 * A run that had started before the end of the turn may have missed its last files. It is waited for, then
 * the files are compared once, so a check that itself writes files cannot start another.
 */
export function checkAfterTurn(workspace: Workspace): Promise<string | undefined> | null {
  const project = useProjects.getState().projects.find((p) => p.id === workspace.projectId);
  const request = project?.check?.automatic ? checkRequestFor(workspace, project) : null;
  if (!request) return null;
  const key = checkKey(request);
  const shared = [...endedTurns].find((turn) => turn.isUnread && checkKey(turn.request) === key);
  if (shared) return shared.verdict;

  let letGo!: () => void;
  const cancelled = new Promise<undefined>((resolve) => { letGo = () => resolve(undefined); });
  const turn: EndedTurn = { request, isUnread: true, letGo, verdict: cancelled };

  const check = async () => {
    const { runs, request: requestCheck } = useProjectChecks.getState();
    const earlier = findCheckRun(runs, key);
    if (earlier?.startedAt !== undefined && !earlier.stopReason) {
      const result = await requestCheck(request, true);
      // Stopped by the user, or it cannot run: another one would not help.
      if (!result || !isVerdict(result)) return undefined;
    }
    // The other agents that end in the same update share this one.
    await Promise.resolve();
    turn.isUnread = false;
    if (!endedTurns.has(turn)) return undefined;
    const [workState, hasChanges] = await Promise.all([
      readWorkState(request).catch(() => null),
      hasUncommittedChanges(request).catch(() => false),
    ]);
    if (!endedTurns.has(turn)) return undefined;
    const latest = useProjectChecks.getState().results[key];
    const last = latest?.command === request.command ? latest : undefined;
    if (!needsAutomaticCheck(last, workState, hasChanges)) return last && workState !== null ? checkVerdictText({ ...last, isUnread: undefined }, false) : undefined;
    const result = await requestCheck(request, true);
    return result && verdictNow(key, result);
  };
  endedTurns.add(turn);
  turn.verdict = Promise.race([check(), cancelled]).finally(() => endedTurns.delete(turn));
  return turn.verdict;
}

/** Ends the automatic checks that match, also those still about to start. */
export function cancelAutomaticChecks(matches: (request: CheckRequest) => boolean, reason: "agent" | "dropped"): void {
  for (const turn of endedTurns) {
    if (!matches(turn.request)) continue;
    endedTurns.delete(turn);
    turn.letGo();
  }
  useProjectChecks.getState().stopAutomatic(matches, reason);
}
