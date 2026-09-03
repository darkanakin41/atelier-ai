import { useCallback, useEffect, useRef, useState } from "react";

export type PausedGitOpState = { inProgress: boolean; conflicted: boolean };

export type UsePausedGitOperationOptions<S extends PausedGitOpState> = {
  folder: string;
  remoteHost?: string;
  idleState: S;
  readState: (folder: string, remoteHost?: string) => Promise<S>;
  continueOp: (folder: string, remoteHost?: string) => Promise<S>;
  abortOp: (folder: string, remoteHost?: string) => Promise<void>;
  // Called once the operation has fully settled — completed cleanly (via
  // apply/continue) or was aborted — so a caller with its own data to refresh
  // (e.g. GitCommitList's commit log) can react.
  onSettled?: () => void;
};

/**
 * Shared state machine for a git operation git itself pauses mid-flight on a
 * conflict (rebase, cherry-pick, …) and hands off to the shared
 * ConflictResolutionPanel. Reads git's own on-disk state on mount — so a
 * paused operation from a previous session (or before an Atelier restart) is
 * detected and resumed for free — and centralizes the Continue/Abort flow
 * every such operation needs identically.
 *
 * Starting the operation itself (rebase's Apply, cherry-pick's per-commit
 * action) stays caller-specific — call `applyResult` with whatever the start
 * call resolves to, and `refreshAfterFailure` if it rejects, so a start that
 * left the operation genuinely paused (not a plain conflict — an empty pick,
 * a failing hook, ...) is still reflected in `state` afterward.
 */
export function usePausedGitOperation<S extends PausedGitOpState>({
  folder,
  remoteHost,
  idleState,
  readState,
  continueOp,
  abortOp,
  onSettled,
}: UsePausedGitOperationOptions<S>) {
  const [checking, setChecking] = useState(true);
  // Distinct from idleState: a state read that failed (e.g. an unreachable
  // remote) must not be presented as "nothing in progress, safe to start" —
  // that's the one state that unlocks starting a new operation.
  const [checkFailed, setCheckFailed] = useState(false);
  const [state, setState] = useState<S>(idleState);
  const [continuing, setContinuing] = useState(false);
  const [aborting, setAborting] = useState(false);
  // Bumped every time a new conflict round starts, so a ConflictResolutionPanel
  // keyed on this remounts and re-fetches instead of sitting on a previous
  // round's now-stale (empty) conflict list. A multi-step operation can
  // legitimately conflict more than once in sequence.
  const [conflictRound, setConflictRound] = useState(0);
  const [retryToken, setRetryToken] = useState(0);
  // Guards every state write below against a stale response landing after
  // folder/remoteHost (or a retry) has already moved on.
  const requestIdRef = useRef(0);

  const readStateRef = useRef(readState);
  readStateRef.current = readState;
  const continueOpRef = useRef(continueOp);
  continueOpRef.current = continueOp;
  const abortOpRef = useRef(abortOp);
  abortOpRef.current = abortOp;
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    setChecking(true);
    setCheckFailed(false);
    readStateRef
      .current(folder, remoteHost)
      .then((result) => {
        if (requestIdRef.current !== requestId) return;
        setState(result);
        if (result.conflicted) setConflictRound((r) => r + 1);
      })
      .catch(() => {
        if (requestIdRef.current !== requestId) return;
        setState(idleState);
        setCheckFailed(true);
      })
      .finally(() => {
        if (requestIdRef.current === requestId) setChecking(false);
      });
    // idleState is a caller-provided constant (not expected to change
    // identity across renders); folder/remoteHost/retryToken are this
    // effect's real triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, remoteHost, retryToken]);

  // On a failed start/continue, the underlying operation can genuinely still
  // be paused (e.g. a non-conflict failure mid-operation) — re-read the real
  // state rather than leaving the caller on a stale idle view, so the user
  // always still has a path to Continue/Abort.
  const refreshAfterFailure = useCallback(() => {
    const requestId = requestIdRef.current;
    return readStateRef
      .current(folder, remoteHost)
      .then((result) => {
        if (requestIdRef.current !== requestId) return;
        setState(result);
        if (result.conflicted) setConflictRound((r) => r + 1);
      })
      .catch(() => {});
  }, [folder, remoteHost]);

  const applyResult = useCallback(
    (result: S) => {
      setState(result);
      if (result.conflicted) {
        setConflictRound((r) => r + 1);
      } else if (!result.inProgress) {
        onSettledRef.current?.();
      }
    },
    [],
  );

  // A synchronous ref, not the `continuing` state, guards re-entrancy:
  // ConflictResolutionPanel's own effect re-invokes `onResolved` on *any*
  // identity change while its (possibly stale) `files` list is still empty —
  // including a change caused by this very call's `continuing` toggling, or
  // by an unrelated re-render of `onSettled` — so a state-dependent identity
  // isn't stable enough to prevent a second, concurrent `--continue`. The ref
  // check is synchronous and can't race itself.
  const continuingRef = useRef(false);

  const handleContinue = useCallback(async () => {
    if (continuingRef.current) return;
    continuingRef.current = true;
    setContinuing(true);
    try {
      const result = await continueOpRef.current(folder, remoteHost);
      applyResult(result);
    } catch (err) {
      await refreshAfterFailure();
      throw err;
    } finally {
      continuingRef.current = false;
      setContinuing(false);
    }
  }, [folder, remoteHost, applyResult, refreshAfterFailure]);

  // Guarded by a synchronous ref, not the `aborting` state, for the same
  // reason `continuingRef` guards `handleContinue`.
  const abortingRef = useRef(false);

  const handleAbort = useCallback(async () => {
    if (abortingRef.current) return;
    abortingRef.current = true;
    setAborting(true);
    try {
      await abortOpRef.current(folder, remoteHost);
      setState(idleState);
      onSettledRef.current?.();
    } finally {
      abortingRef.current = false;
      setAborting(false);
    }
    // idleState is a caller-provided constant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, remoteHost]);

  const retry = useCallback(() => setRetryToken((t) => t + 1), []);

  return {
    checking,
    checkFailed,
    state,
    continuing,
    aborting,
    conflictRound,
    applyResult,
    refreshAfterFailure,
    handleContinue,
    handleAbort,
    retry,
  };
}
