import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { readCurrentGitBranch } from "@/lib/gitBranches";
import { pushGitBranch } from "@/lib/gitSync";

/**
 * Runs a push, pull or fetch, says where and why it failed, and re-reads the
 * ahead/behind counts either way. Resolves to whether it succeeded.
 */
export async function runGitSyncAction(
  where: string,
  action: () => Promise<void>,
  reloadStatus: () => Promise<unknown>,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  let succeeded = true;
  try {
    await action();
  } catch (err) {
    succeeded = false;
    onError?.(err);
    toast.error(parseError(err), { description: where });
  }
  await reloadStatus();
  return succeeded;
}

/** Pushes only while the branch that the user saw is still the one checked out. */
export async function pushOfferedBranch(folder: string, remoteHost: string | undefined, offered: string | null): Promise<void> {
  const branch = await readCurrentGitBranch(folder, remoteHost);
  if (branch && !offered) {
    throw new Error(`Nothing was pushed: the branch was not known. It is ${branch}: push again to go on.`);
  }
  if (branch !== offered) {
    throw new Error(`Nothing was pushed: ${branch ? `the branch is now ${branch}` : "no branch is checked out"}.`);
  }
  await pushGitBranch(folder, remoteHost);
}
