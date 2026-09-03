import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import {
  abortGitRebase,
  applyGitRebase,
  continueGitRebase,
  listGitRebaseCommits,
  readGitRebaseState,
  type RebaseAction,
  type RebaseState,
} from "@/lib/gitRebase";
import { usePausedGitOperation } from "@/lib/usePausedGitOperation";
import { CommandField } from "@/components/molecules/CommandField";
import { RebasePlanRow } from "@/components/molecules/RebasePlanRow";
import { ConflictResolutionPanel } from "@/components/organisms/ConflictResolutionPanel";
import { Button } from "@/components/ui/button";

type Props = {
  folder: string;
  remoteHost?: string;
  /** Called after a rebase finishes (applied cleanly, continued to completion, or was aborted). */
  onChanged?: () => void;
};

type PlanEntry = { hash: string; message: string; action: RebaseAction };

const IDLE_STATE: RebaseState = { inProgress: false, conflicted: false };

/**
 * Interactive rebase: reorder, squash/fixup, and drop commits since a chosen
 * base, then apply. A conflict during application pauses the (real) rebase
 * and hands off to the shared ConflictResolutionPanel; on mount this reads
 * git's own on-disk rebase state, so a rebase left in progress from a
 * previous session (or before an Atelier restart) is detected and resumed
 * here rather than needing any state of Atelier's own. The pause/continue/
 * abort machinery itself is shared with GitCommitList's cherry-pick section
 * via usePausedGitOperation — only starting the operation (Apply here, the
 * per-commit action there) is rebase-/cherry-pick-specific.
 */
export function GitRebaseSection({ folder, remoteHost, onChanged }: Props) {
  const [base, setBase] = useState("");
  const [plan, setPlan] = useState<PlanEntry[] | null>(null);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [applying, setApplying] = useState(false);

  const {
    checking,
    checkFailed,
    state: rebaseState,
    continuing,
    aborting,
    conflictRound,
    applyResult,
    refreshAfterFailure,
    handleContinue,
    handleAbort,
    retry,
  } = usePausedGitOperation<RebaseState>({
    folder,
    remoteHost,
    idleState: IDLE_STATE,
    readState: readGitRebaseState,
    continueOp: continueGitRebase,
    abortOp: abortGitRebase,
    onSettled: () => {
      setPlan(null);
      onChanged?.();
    },
  });

  // The shared hook's own mount effect re-reads rebase state on a
  // folder/remoteHost switch but knows nothing about `plan` — without this,
  // a plan built against the previous repo would survive a switch (GitPanel
  // renders this section without a `key`, so it re-renders rather than
  // remounting) and Apply would send those hashes against the new folder.
  useEffect(() => {
    setPlan(null);
  }, [folder, remoteHost]);

  const handleLoadCommits = async () => {
    const trimmed = base.trim();
    if (!trimmed || loadingCommits) return;
    setLoadingCommits(true);
    try {
      const commits = await listGitRebaseCommits(folder, trimmed, remoteHost);
      setPlan(commits.map((c) => ({ hash: c.hash, message: c.message, action: "pick" as RebaseAction })));
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setLoadingCommits(false);
    }
  };

  const handleMove = (index: number, delta: -1 | 1) => {
    setPlan((prev) => {
      if (!prev) return prev;
      const target = index + delta;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleActionChange = (index: number, action: RebaseAction) => {
    setPlan((prev) => prev?.map((step, i) => (i === index ? { ...step, action } : step)) ?? prev);
  };

  const handleApply = async () => {
    if (!plan || applying) return;
    setApplying(true);
    try {
      const result = await applyGitRebase(
        folder,
        base.trim(),
        plan.map(({ hash, action }) => ({ hash, action })),
        remoteHost,
      );
      applyResult(result);
    } catch (err) {
      toast.error(parseError(err));
      await refreshAfterFailure();
    } finally {
      setApplying(false);
    }
  };

  // useCallback (not a plain arrow function) is load-bearing: ConflictResolutionPanel
  // re-fires `onResolved` whenever its identity changes while its (possibly
  // stale) `files` list is still empty, so a wrapper recreated every render
  // would reintroduce the identity churn GitPanel's memoized `refresh` (see
  // its own comment) exists to avoid — worst case an unbounded `--continue`
  // retry loop if a continue and its refresh both fail without changing state.
  const handleContinueClick = useCallback(() => {
    handleContinue().catch((err) => toast.error(parseError(err)));
  }, [handleContinue]);

  const handleAbortClick = useCallback(() => {
    handleAbort().catch((err) => toast.error(parseError(err)));
  }, [handleAbort]);

  if (checking) return null;

  if (checkFailed) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-micro text-subtle-foreground">Couldn&rsquo;t determine rebase state.</p>
        <Button type="button" variant="secondary" size="sm" className="self-start" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }

  if (rebaseState.inProgress && rebaseState.conflicted) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-micro text-foreground">Rebase paused on a conflict.</p>
        <ConflictResolutionPanel
          key={conflictRound}
          folder={folder}
          remoteHost={remoteHost}
          onResolved={handleContinueClick}
          onAbort={handleAbortClick}
        />
      </div>
    );
  }

  if (rebaseState.inProgress) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-micro text-foreground">Rebase in progress.</p>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm" disabled={continuing} onClick={handleContinueClick}>
            Continue
          </Button>
          <Button type="button" variant="destructive" size="sm" disabled={aborting} onClick={handleAbortClick}>
            Abort
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <CommandField
        id="rebase-base"
        label="Base (rebase onto)"
        value={base}
        onChange={setBase}
        placeholder="e.g. origin/main, or a commit"
      />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={!base.trim() || loadingCommits}
        onClick={handleLoadCommits}
        className="self-start"
      >
        Load commits
      </Button>
      {plan && plan.length === 0 && (
        <p className="font-mono text-micro text-subtle-foreground">No commits between {base.trim()} and HEAD.</p>
      )}
      {plan && plan.length > 0 && (
        <>
          <div className="flex flex-col gap-1">
            {plan.map((step, index) => (
              <RebasePlanRow
                key={step.hash}
                hash={step.hash}
                message={step.message}
                action={step.action}
                index={index}
                total={plan.length}
                disabled={applying}
                onActionChange={(action) => handleActionChange(index, action)}
                onMoveUp={() => handleMove(index, -1)}
                onMoveDown={() => handleMove(index, 1)}
              />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="default" size="sm" disabled={applying} onClick={handleApply}>
              Apply rebase
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={applying} onClick={() => setPlan(null)}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
