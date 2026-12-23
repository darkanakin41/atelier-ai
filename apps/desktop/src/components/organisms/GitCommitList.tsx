import { useCallback, useEffect, useRef, useState, type UIEvent } from "react";
import { toast } from "sonner";
import { parseError } from "@/lib/error";
import { readGitCommitDiff, readGitCommitLog, COMMIT_LOG_PAGE_SIZE, type GitCommit } from "@/lib/gitCommits";
import { abortGitCherryPick, cherryPickGitCommit, continueGitCherryPick, readGitCherryPickState, type CherryPickState } from "@/lib/gitCherryPick";
import type { FileDiff } from "@/lib/gitDiff";
import type { GitCheckout } from "@/lib/runningAgents";
import { useWorkingAgentsConfirm } from "@/lib/useWorkingAgentsConfirm";
import { usePausedGitOperation } from "@/lib/usePausedGitOperation";
import { isScrolledNearBottom } from "@/lib/scroll";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/time";
import { CommitDiffView } from "@/components/organisms/CommitDiffView";
import { ConflictResolutionPanel } from "@/components/organisms/ConflictResolutionPanel";
import { Button } from "@/components/ui/button";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";

type Props = GitCheckout & {
  /** Called after a cherry-pick finishes (applied cleanly, continued to completion, or was aborted). */
  onChanged?: () => void;
};

const IDLE_CHERRY_PICK_STATE: CherryPickState = { inProgress: false, conflicted: false };

export function GitCommitList({ onChanged, ...checkout }: Props) {
  const { folder, remoteHost } = checkout;
  const [commits, setCommits] = useState<GitCommit[]>([]);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [diffFiles, setDiffFiles] = useState<FileDiff[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const loadingMoreRef = useRef(false);
  // Bumped on every folder/remoteHost switch, or once a cherry-pick settles,
  // so an in-flight page fetch from before — which would otherwise append its
  // (now stale) result onto the list, or leave the newly-created commit
  // missing — is recognized as stale and discarded/reloaded.
  const loadGenerationRef = useRef(0);
  const [diffError, setDiffError] = useState<unknown>(null);
  const [loadMoreError, setLoadMoreError] = useState<unknown>(null);
  const [reloadToken, setReloadToken] = useState(0);
  // Tracks which commit's diff is currently wanted, so an out-of-order
  // response (e.g. clicking commit A then B, with A's fetch resolving last)
  // can't overwrite B's diff.
  const diffRequestRef = useRef<string | null>(null);

  // Cherry-pick: a conflict pauses the real `git cherry-pick` and hands off
  // to the shared ConflictResolutionPanel — the pause/continue/abort state
  // machine itself is shared with GitRebaseSection (#437) via
  // usePausedGitOperation; only starting the cherry-pick (handleCherryPick
  // below) is specific to this component.
  const [cherryPicking, setCherryPicking] = useState<string | null>(null);
  const {
    checking: checkingCherryPick,
    checkFailed: cherryPickCheckFailed,
    state: cherryPickState,
    continuing,
    aborting,
    conflictRound,
    applyResult,
    refreshAfterFailure,
    handleContinue,
    handleAbort,
    retry,
  } = usePausedGitOperation<CherryPickState>({
    folder,
    remoteHost,
    idleState: IDLE_CHERRY_PICK_STATE,
    readState: readGitCherryPickState,
    continueOp: continueGitCherryPick,
    abortOp: abortGitCherryPick,
    onSettled: () => {
      setReloadToken((t) => t + 1);
      onChanged?.();
    },
  });

  const { confirmIfAgentsWork, confirmDialogJsx } = useWorkingAgentsConfirm(checkout);

  const handleCherryPick = async (hash: string) => {
    if (cherryPicking || cherryPickState.inProgress) return;
    const ok = await confirmIfAgentsWork({
      title: `Cherry-pick ${hash.slice(0, 7)}?`,
      description: "A cherry-pick changes the files under them and adds a commit to their branch.",
      confirmLabel: "Cherry-pick anyway",
    });
    if (!ok) return;
    setCherryPicking(hash);
    try {
      const result = await cherryPickGitCommit(folder, hash, remoteHost);
      applyResult(result);
    } catch (err) {
      toast.error(parseError(err));
      await refreshAfterFailure();
    } finally {
      setCherryPicking(null);
    }
  };

  // useCallback (not a plain arrow function) is load-bearing here — see
  // GitRebaseSection's matching comment: ConflictResolutionPanel re-fires
  // `onResolved` on any identity change while its `files` list is still
  // empty, so a wrapper recreated every render would reintroduce unwanted
  // churn (worst case an unbounded `--continue` retry loop).
  const handleContinueClick = useCallback(() => {
    handleContinue().catch((err) => toast.error(parseError(err)));
  }, [handleContinue]);

  const handleAbortClick = useCallback(() => {
    handleAbort().catch((err) => toast.error(parseError(err)));
  }, [handleAbort]);

  useEffect(() => {
    const generation = ++loadGenerationRef.current;
    loadingMoreRef.current = false;
    diffRequestRef.current = null;
    setCommits([]);
    setPage(0);
    setHasMore(true);
    setLoadingMore(false);
    setSelectedHash(null);
    setDiffFiles(null);

    setLoadError(null);
    setLoadMoreError(null);
    readGitCommitLog(folder, 0, remoteHost)
      .then((result) => {
        if (generation !== loadGenerationRef.current) return;
        setCommits(result);
        setHasMore(result.length === COMMIT_LOG_PAGE_SIZE);
      })
      .catch((e) => {
        if (generation !== loadGenerationRef.current) return;
        setCommits([]);
        setHasMore(false);
        setLoadError(e);
      });
  }, [folder, remoteHost, reloadToken]);

  const loadMore = () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    const generation = loadGenerationRef.current;
    const nextPage = page + 1;
    readGitCommitLog(folder, nextPage, remoteHost)
      .then((result) => {
        if (generation !== loadGenerationRef.current) return;
        setCommits((prev) => [...prev, ...result]);
        setPage(nextPage);
        setHasMore(result.length === COMMIT_LOG_PAGE_SIZE);
      })
      .catch((e) => {
        if (generation === loadGenerationRef.current) setLoadMoreError(e);
      })
      .finally(() => {
        if (generation === loadGenerationRef.current) {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  };

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    if (loadMoreError === null && isScrolledNearBottom(e.currentTarget)) loadMore();
  };

  const handleSelect = (hash: string) => {
    setSelectedHash(hash);
    setDiffFiles(null);
    setDiffError(null);
    diffRequestRef.current = hash;
    readGitCommitDiff(folder, hash, remoteHost)
      .then((files) => {
        if (diffRequestRef.current === hash) setDiffFiles(files);
      })
      .catch((e) => {
        if (diffRequestRef.current === hash) setDiffError(e);
      });
  };

  if (checkingCherryPick) return null;

  if (cherryPickCheckFailed) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-xs text-subtle-foreground">Couldn&rsquo;t determine cherry-pick state.</p>
        <Button type="button" variant="secondary" size="sm" className="self-start" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  }

  if (cherryPickState.inProgress && cherryPickState.conflicted) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-xs text-foreground">Cherry-pick paused on a conflict.</p>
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

  if (cherryPickState.inProgress) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-mono text-xs text-foreground">Cherry-pick in progress.</p>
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

  if (loadError !== null) {
    return <AsyncStatusIndicator status="error" error={loadError} onRetry={() => setReloadToken((t) => t + 1)} />;
  }

  if (selectedHash) {
    return (
      <CommitDiffView
        files={diffFiles}
        error={diffError}
        onRetry={() => handleSelect(selectedHash)}
        onBack={() => {
          diffRequestRef.current = null;
          setSelectedHash(null);
          setDiffFiles(null);
        }}
      />
    );
  }

  if (commits.length === 0) {
    return <p className="font-mono text-xs text-subtle-foreground">Nothing here yet.</p>;
  }

  return (
    <div onScroll={handleScroll} className={cn("flex flex-col gap-0.5", SCROLLABLE_LIST)}>
      {commits.map((commit) => (
        <div key={commit.hash} className="flex items-center gap-1 rounded px-1 py-1 hover:bg-surface-2">
          <button
            type="button"
            onClick={() => handleSelect(commit.hash)}
            className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
          >
            <div className="flex items-center gap-1.5 font-mono text-xs">
              <span className="text-subtle-foreground">{commit.hash.slice(0, 7)}</span>
              <span className="truncate text-foreground">{commit.message}</span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-xs text-subtle-foreground">
              <span>{commit.author}</span>
              <span title={commit.date}>{formatRelativeTime(Date.parse(commit.date))}</span>
            </div>
          </button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={cherryPicking !== null}
            onClick={() => handleCherryPick(commit.hash)}
            title={`Cherry-pick ${commit.hash.slice(0, 7)} onto the current branch`}
          >
            {cherryPicking === commit.hash ? "Picking…" : "Cherry-pick"}
          </Button>
        </div>
      ))}
      {loadingMore && <p className="px-1 py-1 font-mono text-xs text-subtle-foreground">Loading…</p>}
      {loadMoreError !== null && (
        <AsyncStatusIndicator status="error" error={loadMoreError} onRetry={loadMore} subject="older commits" className="px-1 py-1" />
      )}
      {confirmDialogJsx}
    </div>
  );
}
