import { useState } from "react";
import { toast } from "sonner";
import { isDivergedPullError, parseError } from "@/lib/error";
import {
  abortGitMerge,
  fetchGitRemote,
  mergeGitBranch,
  pullGitBranch,
  pushGitBranch,
  type GitSyncStatus,
} from "@/lib/gitSync";
import { runGitSyncAction } from "@/lib/gitSyncAction";
import { workspaceRootLabel } from "@/lib/workspaceRootLabel";
import { AheadBehindChips } from "@/components/molecules/AheadBehindChips";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { Button } from "@/components/ui/button";
import { ConflictResolutionPanel } from "@/components/organisms/ConflictResolutionPanel";

type Props = {
  workspaceId: string;
  folder: string;
  remoteHost?: string;
  /** Called after a successful push, pull, or fetch, so a parent showing dirty/branch info elsewhere can refresh it. */
  onChanged?: () => void;
  /** Ahead/behind counts, owned by the parent (see useGitSyncStatus) so its header can show them too. */
  status: GitSyncStatus | null;
  /** Why `status` could not be read, or null. */
  statusError?: unknown;
  onReloadStatus: () => Promise<unknown>;
};

type Action = "push" | "pull" | "fetch" | "merge" | "abort" | null;

export function GitSyncSection({ workspaceId, folder, remoteHost, onChanged, status, statusError = null, onReloadStatus }: Props) {
  const [busy, setBusy] = useState<Action>(null);
  // Set when a pull fails because the branches have diverged (offers "Merge
  // & resolve conflicts"), and while that merge's conflicts are being worked
  // through in the shared ConflictResolutionPanel.
  const [diverged, setDiverged] = useState(false);
  const [resolvingConflicts, setResolvingConflicts] = useState(false);

  const run = async (action: Action, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(action);
    const succeeded = await runGitSyncAction(workspaceRootLabel(workspaceId, folder), fn, onReloadStatus, (err) => {
      if (action === "pull" && isDivergedPullError(err)) setDiverged(true);
    });
    if (succeeded) {
      setDiverged(false);
      onChanged?.();
    }
    setBusy(null);
  };

  const handleMergeAndResolve = async () => {
    if (busy) return;
    setBusy("merge");
    try {
      await mergeGitBranch(folder, remoteHost);
      setDiverged(false);
      setResolvingConflicts(true);
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setBusy(null);
    }
  };

  const handleConflictsResolved = () => {
    setResolvingConflicts(false);
    void onReloadStatus();
    onChanged?.();
  };

  const handleAbortMerge = async () => {
    if (busy) return;
    setBusy("abort");
    try {
      await abortGitMerge(folder, remoteHost);
      setResolvingConflicts(false);
      // The abort leaves the branch back in the same diverged state the
      // "Merge & resolve conflicts" action was offered for — restore that
      // banner rather than requiring another failed Pull to bring it back.
      setDiverged(true);
      await onReloadStatus();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {statusError !== null && (
        <AsyncStatusIndicator status="error" error={statusError} onRetry={() => void onReloadStatus()} subject="sync status" className="p-0" />
      )}
      {status?.hasUpstream && (
        <div className="flex items-center gap-1">
          <AheadBehindChips ahead={status.ahead} behind={status.behind} />
          {status.ahead === 0 && status.behind === 0 && (
            <span className="font-mono text-xs text-subtle-foreground">Up to date with upstream</span>
          )}
        </div>
      )}
      {status != null && !status.hasUpstream && (
        <p className="font-mono text-xs text-subtle-foreground">No upstream configured.</p>
      )}
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy !== null}
          onClick={() => run("push", () => pushGitBranch(folder, remoteHost))}
        >
          Push
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy !== null}
          onClick={() => run("pull", () => pullGitBranch(folder, remoteHost))}
        >
          Pull
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy !== null}
          onClick={() => run("fetch", () => fetchGitRemote(folder, remoteHost))}
        >
          Fetch
        </Button>
      </div>
      {diverged && !resolvingConflicts && (
        <div className="flex flex-col gap-1.5 rounded border border-signal-amber/30 bg-signal-amber-glow p-2">
          <p className="font-mono text-xs text-foreground">Your branch and the remote have diverged.</p>
          <Button type="button" variant="secondary" size="sm" disabled={busy !== null} onClick={handleMergeAndResolve} className="self-start">
            Merge &amp; resolve conflicts
          </Button>
        </div>
      )}
      {resolvingConflicts && (
        <ConflictResolutionPanel folder={folder} remoteHost={remoteHost} onResolved={handleConflictsResolved} onAbort={handleAbortMerge} />
      )}
    </div>
  );
}
