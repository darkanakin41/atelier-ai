import { toast } from "sonner";
import { parseError } from "@/lib/error";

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
