import { useCallback, useEffect, useState } from "react";
import { readGitRepoInfo, type GitRepoInfo } from "@/lib/gitRepoInfo";
import { Chip } from "@/components/atoms/Chip";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { CollapsibleSection } from "@/components/molecules/CollapsibleSection";
import { GitBranchList } from "@/components/organisms/GitBranchList";
import { GitCommitList } from "@/components/organisms/GitCommitList";
import { GitGraphSection } from "@/components/organisms/GitGraphSection";
import { GitRebaseSection } from "@/components/organisms/GitRebaseSection";
import { GitStashList } from "@/components/organisms/GitStashList";
import { GitSyncSection } from "@/components/organisms/GitSyncSection";
import { GitWorktreeList } from "@/components/organisms/GitWorktreeList";

type Props = {
  folder: string;
  remoteHost?: string;
};

export function GitPanel({ folder, remoteHost }: Props) {
  const [info, setInfo] = useState<GitRepoInfo | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Re-read after a checkout or worktree create/remove so the always-visible
  // branch chip and worktree count don't go stale after the panel's own
  // actions. Memoized (stable across re-renders unless folder/remoteHost
  // change) so a child that depends on this identity for correctness — e.g.
  // GitRebaseSection's Continue handler — doesn't get an extra unwanted
  // identity churn every time this component re-renders.
  const refresh = useCallback(() => {
    readGitRepoInfo(folder, remoteHost)
      .then((result) => {
        setInfo(result);
        setError(null);
      })
      .catch(setError);
  }, [folder, remoteHost]);

  useEffect(() => {
    setInfo(null);
    setError(null);
    let cancelled = false;
    readGitRepoInfo(folder, remoteHost)
      .then((result) => {
        if (!cancelled) setInfo(result);
      })
      .catch((e) => {
        if (!cancelled) setError(e);
      });
    return () => {
      cancelled = true;
    };
  }, [folder, remoteHost]);

  if (error !== null) {
    return (
      <div className="flex flex-1 flex-col">
        <ConsoleCardHeader label="Git" />
        <AsyncStatusIndicator status="error" error={error} onRetry={refresh} />
      </div>
    );
  }

  if (info === null) {
    return (
      <div className="flex flex-1 flex-col">
        <ConsoleCardHeader label="Git" />
        <AsyncStatusIndicator status="loading" />
      </div>
    );
  }

  if (!info.isRepo) {
    return (
      <div className="flex flex-1 items-center justify-center px-4">
        <p className="text-center font-mono text-micro text-subtle-foreground">Not a git repository.</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ConsoleCardHeader label="Git" className="flex shrink-0 items-center justify-between">
        <div className="flex items-center gap-1">
          {info.branch && (
            <Chip tone="muted" variant="outline" size="2xs" className="font-mono" title={`Current branch: ${info.branch}`}>
              {info.branch}
            </Chip>
          )}
          {info.dirtyCount > 0 && (
            <Chip
              tone="warning"
              variant="outline"
              size="2xs"
              className="font-mono"
              title={`${info.dirtyCount} uncommitted file${info.dirtyCount === 1 ? "" : "s"}`}
            >
              {info.dirtyCount}
            </Chip>
          )}
        </div>
      </ConsoleCardHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-2">
        <CollapsibleSection title="Sync" defaultCollapsed>
          <GitSyncSection folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection title="Branches" defaultCollapsed>
          <GitBranchList folder={folder} remoteHost={remoteHost} onCheckedOut={refresh} />
        </CollapsibleSection>
        <CollapsibleSection title="Commits" defaultCollapsed>
          <GitCommitList folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection title="Graph" defaultCollapsed>
          <GitGraphSection folder={folder} remoteHost={remoteHost} />
        </CollapsibleSection>
        <CollapsibleSection title="Rebase" defaultCollapsed>
          <GitRebaseSection folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection title="Stash" defaultCollapsed>
          <GitStashList folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection
          title="Worktrees"
          defaultCollapsed
          summary={info.worktrees.length > 0 ? `${info.worktrees.length}` : undefined}
        >
          <GitWorktreeList folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
      </div>
    </div>
  );
}
