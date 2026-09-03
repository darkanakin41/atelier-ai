import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { isDivergedPullError, parseError } from "@/lib/error";
import {
  abortGitMerge,
  fetchGitRemote,
  mergeGitBranch,
  pullGitBranch,
  pushGitBranch,
  readGitSyncStatus,
  type GitSyncStatus,
} from "@/lib/gitSync";
import { Chip } from "@/components/atoms/Chip";
import { Button } from "@/components/ui/button";
import { ConflictResolutionPanel } from "@/components/organisms/ConflictResolutionPanel";

type Props = {
  folder: string;
  remoteHost?: string;
  /** Called after a successful push, pull, or fetch, so a parent showing dirty/branch info elsewhere can refresh it. */
  onChanged?: () => void;
};

type Action = "push" | "pull" | "fetch" | "merge" | "abort" | null;

export function GitSyncSection({ folder, remoteHost, onChanged }: Props) {
  const [status, setStatus] = useState<GitSyncStatus | null>(null);
  const [busy, setBusy] = useState<Action>(null);
  // Set when a pull fails because the branches have diverged (offers "Merge
  // & resolve conflicts"), and while that merge's conflicts are being worked
  // through in the shared ConflictResolutionPanel.
  const [diverged, setDiverged] = useState(false);
  const [resolvingConflicts, setResolvingConflicts] = useState(false);
  // Bumped on every folder/remoteHost change — an in-flight push/pull/fetch's
  // post-action refresh checks against this before writing state, so it
  // can't land another workspace's ahead/behind counts if the panel switches
  // folders while the action is still running.
  const requestIdRef = useRef(0);

  const loadStatus = (requestId: number) => {
    return readGitSyncStatus(folder, remoteHost)
      .then((result) => {
        if (requestIdRef.current === requestId) setStatus(result);
      })
      .catch(() => {
        if (requestIdRef.current === requestId) setStatus(null);
      });
  };

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    setStatus(null);
    loadStatus(requestId);
    // loadStatus intentionally omitted: it's redefined every render but only
    // depends on folder/remoteHost, which are already deps here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, remoteHost]);

  const run = async (action: Action, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(action);
    const requestId = requestIdRef.current;
    try {
      await fn();
      setDiverged(false);
      await loadStatus(requestId);
      onChanged?.();
    } catch (err) {
      if (action === "pull" && isDivergedPullError(err)) setDiverged(true);
      toast.error(parseError(err));
      await loadStatus(requestId);
    } finally {
      setBusy(null);
    }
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
    loadStatus(requestIdRef.current);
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
      await loadStatus(requestIdRef.current);
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {status?.hasUpstream && (
        <div className="flex items-center gap-1">
          {status.ahead > 0 && (
            <Chip tone="info" variant="outline" size="2xs" className="font-mono" title={`${status.ahead} commit${status.ahead === 1 ? "" : "s"} ahead of upstream`}>
              ↑{status.ahead}
            </Chip>
          )}
          {status.behind > 0 && (
            <Chip tone="warning" variant="outline" size="2xs" className="font-mono" title={`${status.behind} commit${status.behind === 1 ? "" : "s"} behind upstream`}>
              ↓{status.behind}
            </Chip>
          )}
          {status.ahead === 0 && status.behind === 0 && (
            <span className="font-mono text-micro text-subtle-foreground">Up to date with upstream</span>
          )}
        </div>
      )}
      {status != null && !status.hasUpstream && (
        <p className="font-mono text-micro text-subtle-foreground">No upstream configured.</p>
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
          <p className="font-mono text-micro text-foreground">Your branch and the remote have diverged.</p>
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
