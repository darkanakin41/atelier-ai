import {
  checkKey,
  checkRequestFor,
  checkVerdictText,
  describeCheckResult,
  isOutOfDate,
  needsAutomaticCheck,
  readWorkState,
  type CheckRequest,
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
  useAnnouncer.getState().announce(`${describeCheckResult(result, false, request.host).label}: ${request.command}`);
}

async function hasUncommittedChanges({ host, folder }: CheckRequest): Promise<boolean> {
  const read = () => readGitStatus(folder, host);
  const status = await (host ? queueHostRead(host, read) : withTimeout(read(), HOST_READ_TIMEOUT_MS));
  return Object.keys(status).length > 0;
}

const asked = new Map<string, { request: CheckRequest; verdict: Promise<string | undefined> }>();

/**
 * Checks the folder of an agent that ended its turn, when its project has that on. Null when it does not.
 * Settles with the text to notify, or undefined without a verdict.
 * The agents of one folder that end together share one check.
 */
export function checkAfterTurn(workspace: Workspace): Promise<string | undefined> | null {
  const project = useProjects.getState().projects.find((p) => p.id === workspace.projectId);
  const request = project?.check?.automatic ? checkRequestFor(workspace, project) : null;
  if (!request) return null;
  const key = checkKey(request);
  const known = asked.get(key);
  if (known) return known.verdict;

  const check = async () => {
    const [workState, hasChanges] = await Promise.all([
      readWorkState(request).catch(() => null),
      hasUncommittedChanges(request).catch(() => false),
    ]);
    if (asked.get(key) !== entry) return undefined;
    const latest = useProjectChecks.getState().results[key];
    const last = latest?.command === request.command ? latest : undefined;
    if (!needsAutomaticCheck(last, workState, hasChanges)) return last && checkVerdictText(last, false);
    const result = await useProjectChecks.getState().request(request, true);
    return result && checkVerdictText(result, isOutOfDate(result, useProjectChecks.getState().workStates[key]));
  };
  const verdict = check().finally(() => {
    if (asked.get(key) === entry) asked.delete(key);
  });
  const entry = { request, verdict };
  asked.set(key, entry);
  return verdict;
}

/** Ends the automatic checks that match, also those still about to start. */
export function cancelAutomaticChecks(matches: (request: CheckRequest) => boolean, reason: "agent" | "dropped"): void {
  for (const [key, { request }] of asked) if (matches(request)) asked.delete(key);
  useProjectChecks.getState().stopAutomatic(matches, reason);
}
