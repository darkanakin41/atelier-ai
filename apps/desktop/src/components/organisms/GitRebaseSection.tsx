import { useCallback, useEffect, useRef, useState } from "react";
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
 * here rather than needing any state of Atelier's own.
 */
export function GitRebaseSection({ folder, remoteHost, onChanged }: Props) {
  const [checking, setChecking] = useState(true);
  // Distinct from IDLE_STATE: a state read that failed (e.g. an unreachable
  // remote) must not be presented as "no rebase in progress, safe to Apply"
  // — that's the one state that unlocks starting a new rebase.
  const [checkFailed, setCheckFailed] = useState(false);
  const [rebaseState, setRebaseState] = useState<RebaseState>(IDLE_STATE);
  const [base, setBase] = useState("");
  const [plan, setPlan] = useState<PlanEntry[] | null>(null);
  const [loadingCommits, setLoadingCommits] = useState(false);
  const [applying, setApplying] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [aborting, setAborting] = useState(false);
  // Bumped every time a new conflict round starts (an Apply/Continue call
  // resolves with `conflicted: true`) so ConflictResolutionPanel — keyed on
  // this — remounts and re-fetches, instead of sitting on the previous
  // round's now-stale (empty) conflict list. A reorder can legitimately
  // conflict at more than one step in sequence (see rebase.rs's own tests),
  // so this isn't an edge case.
  const [conflictRound, setConflictRound] = useState(0);
  const requestIdRef = useRef(0);

  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    setChecking(true);
    setCheckFailed(false);
    setPlan(null);
    readGitRebaseState(folder, remoteHost)
      .then((result) => {
        if (requestIdRef.current !== requestId) return;
        setRebaseState(result);
        if (result.conflicted) setConflictRound((r) => r + 1);
      })
      .catch(() => {
        if (requestIdRef.current !== requestId) return;
        setRebaseState(IDLE_STATE);
        setCheckFailed(true);
      })
      .finally(() => {
        if (requestIdRef.current === requestId) setChecking(false);
      });
  }, [folder, remoteHost, retryToken]);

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

  // On a failed Apply/Continue, the underlying rebase can genuinely still be
  // paused (e.g. a non-conflict failure mid-rebase) — re-read the real state
  // rather than leaving the UI on its previous (now stale) branch, so the
  // user always still has a path to Continue/Abort. Guarded by the same
  // requestId the mount effect uses: a folder/remoteHost switch while this
  // is in flight must not write the old workspace's state over the new one.
  const refreshAfterFailure = () => {
    const requestId = requestIdRef.current;
    readGitRebaseState(folder, remoteHost)
      .then((result) => {
        if (requestIdRef.current !== requestId) return;
        setRebaseState(result);
        if (result.conflicted) setConflictRound((r) => r + 1);
      })
      .catch(() => {});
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
      setRebaseState(result);
      if (result.conflicted) setConflictRound((r) => r + 1);
      if (!result.inProgress) {
        setPlan(null);
        onChanged?.();
      }
    } catch (err) {
      toast.error(parseError(err));
      refreshAfterFailure();
    } finally {
      setApplying(false);
    }
  };

  // A synchronous ref, not the `continuing` state, guards re-entrancy:
  // ConflictResolutionPanel's own effect re-invokes `onResolved` on *any*
  // identity change while its (possibly stale) `files` list is still empty
  // — including a change caused by this very call's `continuing` toggling,
  // or by an unrelated re-render of `onChanged` — so a state-dependent
  // identity is not actually stable enough to prevent a second, concurrent
  // `rebase --continue`. The ref check is synchronous and can't race itself.
  const continuingRef = useRef(false);

  const handleContinue = useCallback(async () => {
    if (continuingRef.current) return;
    continuingRef.current = true;
    setContinuing(true);
    try {
      const result = await continueGitRebase(folder, remoteHost);
      setRebaseState(result);
      if (result.conflicted) {
        setConflictRound((r) => r + 1);
      } else if (!result.inProgress) {
        setPlan(null);
        onChanged?.();
      }
    } catch (err) {
      toast.error(parseError(err));
      refreshAfterFailure();
    } finally {
      continuingRef.current = false;
      setContinuing(false);
    }
  }, [folder, remoteHost, onChanged]);

  const handleAbort = async () => {
    if (aborting) return;
    setAborting(true);
    try {
      await abortGitRebase(folder, remoteHost);
      setRebaseState(IDLE_STATE);
      setPlan(null);
      onChanged?.();
    } catch (err) {
      toast.error(parseError(err));
    } finally {
      setAborting(false);
    }
  };

  if (checking) return null;

  if (checkFailed) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-micro text-subtle-foreground">Couldn&rsquo;t determine rebase state.</p>
        <Button type="button" variant="secondary" size="sm" className="self-start" onClick={() => setRetryToken((t) => t + 1)}>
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
          onResolved={handleContinue}
          onAbort={handleAbort}
        />
      </div>
    );
  }

  if (rebaseState.inProgress) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-micro text-foreground">Rebase in progress.</p>
        <div className="flex items-center gap-1.5">
          <Button type="button" variant="secondary" size="sm" disabled={continuing} onClick={handleContinue}>
            Continue
          </Button>
          <Button type="button" variant="destructive" size="sm" disabled={aborting} onClick={handleAbort}>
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
