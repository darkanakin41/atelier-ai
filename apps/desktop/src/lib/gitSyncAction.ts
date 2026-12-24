import { toast } from "sonner";
import { parseError } from "@/lib/error";

/**
 * Runs a push, pull or fetch, says why it failed, and re-reads the ahead/behind
 * counts either way. Resolves to whether it succeeded.
 */
export async function runGitSyncAction(
  action: () => Promise<void>,
  reloadStatus: () => Promise<void>,
  onError?: (error: unknown) => void,
): Promise<boolean> {
  let succeeded = true;
  try {
    await action();
  } catch (err) {
    succeeded = false;
    onError?.(err);
    toast.error(parseError(err));
  }
  await reloadStatus();
  return succeeded;
}
