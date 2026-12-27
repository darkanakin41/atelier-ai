import { useCallback, useEffect, useRef, useState } from "react";
import { GitBranch } from "lucide-react";
import { readGitRepoInfo, type GitRepoInfo } from "@/lib/gitRepoInfo";
import { Chip } from "@/components/atoms/Chip";
import { EmptyState } from "@/components/atoms/EmptyState";
import { UnknownCountChip } from "@/components/atoms/UnknownCountChip";
import { AheadBehindChips } from "@/components/molecules/AheadBehindChips";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { CollapsibleSection } from "@/components/molecules/CollapsibleSection";
import { PanelHeader } from "@/components/molecules/PanelHeader";
import { GitBranchList } from "@/components/organisms/GitBranchList";
import { GitCommitList } from "@/components/organisms/GitCommitList";
import { GitGraphSection } from "@/components/organisms/GitGraphSection";
import { GitRebaseSection } from "@/components/organisms/GitRebaseSection";
import { GitStashList } from "@/components/organisms/GitStashList";
import { GitSyncSection } from "@/components/organisms/GitSyncSection";
import { GitWorktreeList } from "@/components/organisms/GitWorktreeList";
import type { GitSyncState } from "@/lib/useGitSyncStatus";
import { Button } from "@/components/ui/button";
import { useWorkspaceScopedLayoutField } from "@/lib/useWorkspaceScopedLayoutField";

type Props = {
  folder: string;
  remoteHost?: string;
  workspaceId: string;
  /** Owned by the parent, which offers a push from the Diff tab too. */
  sync: GitSyncState;
  /** Bumped by the parent after a change made outside this panel (e.g. a commit or a push from the Diff tab). */
  refreshToken?: number;
  /** Only for a linked worktree. */
  onFinishWorktree?: () => void;
};

type GitSectionId = "sync" | "branches" | "commits" | "graph" | "rebase" | "stash" | "worktrees";

// Single source of truth for each section's default collapse state — read as
// the fallback below whenever a section has no persisted entry yet. Sync and
// Branches are what most visits to this tab are for, so they start open.
const GIT_PANEL_SECTIONS_DEFAULT_COLLAPSED: Record<GitSectionId, boolean> = {
  sync: false,
  branches: false,
  commits: true,
  graph: true,
  rebase: true,
  stash: true,
  worktrees: true,
};

const EMPTY_COLLAPSED_SECTIONS: Partial<Record<GitSectionId, boolean>> = {};

export function GitPanel({ folder, remoteHost, workspaceId, sync, refreshToken, onFinishWorktree }: Props) {
  const [info, setInfo] = useState<GitRepoInfo | null>(null);
  const [error, setError] = useState<unknown>(null);
  const { status: syncStatus, error: syncError, reload: reloadSyncStatus } = sync;
  const [collapsedSections, setCollapsedSections] = useWorkspaceScopedLayoutField(
    "gitPanelSectionsCollapsedByWorkspace",
    workspaceId,
    EMPTY_COLLAPSED_SECTIONS,
  );
  const sectionProps = useCallback(
    (id: GitSectionId) => ({
      collapsed: collapsedSections[id] ?? GIT_PANEL_SECTIONS_DEFAULT_COLLAPSED[id],
      onCollapsedChange: (collapsed: boolean) =>
        setCollapsedSections((prev) => ({ ...prev, [id]: collapsed })),
    }),
    [collapsedSections, setCollapsedSections],
  );

  // Re-read after a checkout or worktree create/remove so the always-visible
  // branch chip and worktree count don't go stale after the panel's own
  // actions. Memoized (stable across re-renders unless folder/remoteHost
  // change) so a child that depends on this identity for correctness — e.g.
  // GitRebaseSection's Continue handler — doesn't get an extra unwanted
  // identity churn every time this component re-renders.
  const refreshInfo = useCallback(() => {
    readGitRepoInfo(folder, remoteHost)
      .then((result) => {
        setInfo(result);
        setError(null);
      })
      .catch(setError);
  }, [folder, remoteHost]);

  const refresh = useCallback(() => {
    refreshInfo();
    void reloadSyncStatus();
  }, [refreshInfo, reloadSyncStatus]);

  const lastRefreshTokenRef = useRef(refreshToken);
  useEffect(() => {
    if (lastRefreshTokenRef.current === refreshToken) return;
    lastRefreshTokenRef.current = refreshToken;
    refreshInfo();
  }, [refreshToken, refreshInfo]);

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
        <PanelHeader title="Source control" />
        <AsyncStatusIndicator status="error" error={error} onRetry={refresh} />
      </div>
    );
  }

  if (info === null) {
    return (
      <div className="flex flex-1 flex-col">
        <PanelHeader title="Source control" />
        <AsyncStatusIndicator status="loading" />
      </div>
    );
  }

  if (!info.isRepo) {
    return (
      <EmptyState
        icon={GitBranch}
        title="Not a git repository."
        description="Run git init in a terminal to start tracking this folder."
        className="flex-1 px-4 text-center"
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader title="Source control" className="justify-between">
        <div className="flex items-center gap-1">
          {info.branch && (
            <Chip tone="muted" variant="outline" className="font-mono" title={`Current branch: ${info.branch}`}>
              {info.branch}
            </Chip>
          )}
          {info.dirtyCount > 0 && (
            <Chip
              tone="warning"
              variant="outline"
              className="font-mono"
              title={`${info.dirtyCount} uncommitted file${info.dirtyCount === 1 ? "" : "s"}`}
            >
              {info.dirtyCount}
            </Chip>
          )}
          {syncStatus?.hasUpstream && <AheadBehindChips ahead={syncStatus.ahead} behind={syncStatus.behind} />}
          {syncError !== null && <UnknownCountChip label="Couldn't read ahead/behind counts" />}
          {onFinishWorktree && (
            <Button type="button" variant="outline" size="xs" onClick={onFinishWorktree}>
              Finish this worktree
            </Button>
          )}
        </div>
      </PanelHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-2">
        <CollapsibleSection title="Sync" {...sectionProps("sync")}>
          <GitSyncSection workspaceId={workspaceId} folder={folder} remoteHost={remoteHost} onChanged={refreshInfo} status={syncStatus} statusError={syncError} onReloadStatus={reloadSyncStatus} />
        </CollapsibleSection>
        <CollapsibleSection title="Branches" {...sectionProps("branches")}>
          <GitBranchList
            folder={folder}
            remoteHost={remoteHost}
            workspaceId={workspaceId}
            repoPrefix={info.repoPrefix}
            worktrees={info.worktrees}
            onChanged={refresh}
          />
        </CollapsibleSection>
        <CollapsibleSection title="Commits" {...sectionProps("commits")}>
          <GitCommitList folder={folder} remoteHost={remoteHost} repoPrefix={info.repoPrefix} worktrees={info.worktrees} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection title="Graph" {...sectionProps("graph")}>
          <GitGraphSection folder={folder} remoteHost={remoteHost} />
        </CollapsibleSection>
        <CollapsibleSection title="Rebase" {...sectionProps("rebase")}>
          <GitRebaseSection folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection title="Stash" {...sectionProps("stash")}>
          <GitStashList folder={folder} remoteHost={remoteHost} onChanged={refresh} />
        </CollapsibleSection>
        <CollapsibleSection
          title="Worktrees"
          {...sectionProps("worktrees")}
          summary={info.worktrees.length > 0 ? `${info.worktrees.length}` : undefined}
        >
          <GitWorktreeList
            folder={folder}
            remoteHost={remoteHost}
            workspaceId={workspaceId}
            worktrees={info.worktrees}
            repoPrefix={info.repoPrefix}
            onChanged={refresh}
          />
        </CollapsibleSection>
      </div>
    </div>
  );
}
