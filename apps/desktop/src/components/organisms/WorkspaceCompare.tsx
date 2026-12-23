import { useEffect, useId, useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { EmptyState } from "@/components/atoms/EmptyState";
import { GitStatusChip } from "@/components/atoms/GitStatusChip";
import { LoadingState } from "@/components/atoms/LoadingState";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { PageHeader } from "@/components/molecules/PageHeader";
import { Button } from "@/components/ui/button";
import { readGitDiff, readRemoteGitDiff, type GitDiff } from "@/lib/gitDiff";
import {
  compareSummary,
  compareWorkspaceFiles,
  hasStatsDelta,
  summarizeDiffFile,
  type CompareFile,
  type ComparedFile,
} from "@/lib/workspaceCompare";
import { useProjects } from "@/store/projects";
import { useWorkspaces, type Workspace } from "@/store/workspaces";

type Props = {
  leftWorkspaceId: string;
  rightWorkspaceId: string;
  onClose: () => void;
  onPickLeft?: (id: string) => void;
  onPickRight?: (id: string) => void;
};

type SideKey = "left" | "right";

type DiffLoad =
  | { status: "idle" | "loading"; files: GitDiff; error: null }
  | { status: "ready"; files: GitDiff; error: null }
  | { status: "error"; files: GitDiff; error: unknown };

function useWorkspaceDiff(workspace: Workspace | undefined, reloadToken: number): DiffLoad {
  const [load, setLoad] = useState<DiffLoad>({ status: "idle", files: [], error: null });
  const folder = workspace?.folder;
  const host = workspace?.remoteHost;

  useEffect(() => {
    if (!folder) {
      setLoad({ status: "idle", files: [], error: null });
      return;
    }

    let cancelled = false;
    setLoad({ status: "loading", files: [], error: null });

    const request = host ? readRemoteGitDiff(host, folder, "all") : readGitDiff(folder, "all");
    request
      .then((files) => {
        if (!cancelled) setLoad({ status: "ready", files, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ status: "error", files: [], error });
      });

    return () => {
      cancelled = true;
    };
  }, [folder, host, reloadToken]);

  return load;
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

function totalOf(files: CompareFile[]) {
  return files.reduce(
    (acc, file) => ({
      added: acc.added + file.added,
      removed: acc.removed + file.removed,
    }),
    { added: 0, removed: 0 },
  );
}

export function WorkspaceCompare({ leftWorkspaceId, rightWorkspaceId, onClose, onPickLeft, onPickRight }: Props) {
  const idBase = useId();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const projects = useProjects((s) => s.projects);
  const [leftReload, setLeftReload] = useState(0);
  const [rightReload, setRightReload] = useState(0);

  const leftWorkspace = workspaces.find((workspace) => workspace.id === leftWorkspaceId);
  const rightWorkspace = workspaces.find((workspace) => workspace.id === rightWorkspaceId);
  const leftDiff = useWorkspaceDiff(leftWorkspace, leftReload);
  const rightDiff = useWorkspaceDiff(rightWorkspace, rightReload);

  const bothReady = leftDiff.status === "ready" && rightDiff.status === "ready";
  // An untracked file missing from one side would read as "only" on the other.
  const bothComplete = bothReady && !leftDiff.files.untrackedError && !rightDiff.files.untrackedError;
  const comparison = useMemo(
    () => compareWorkspaceFiles(leftDiff.files, rightDiff.files),
    [leftDiff.files, rightDiff.files],
  );
  const summary = useMemo(() => compareSummary(comparison), [comparison]);
  const sharedChanged = useMemo(() => comparison.both.filter(hasStatsDelta), [comparison.both]);

  // Both pickers offer only the pair's project: the copy promises a
  // same-project comparison, so the selection must not be able to break it.
  const pairProjectId = leftWorkspace?.projectId ?? rightWorkspace?.projectId;
  const pairWorkspaces = useMemo(
    () => workspaces.filter((workspace) => !pairProjectId || workspace.projectId === pairProjectId),
    [workspaces, pairProjectId],
  );

  const leftRows = useMemo(() => leftDiff.files.map(summarizeDiffFile), [leftDiff.files]);
  const rightRows = useMemo(() => rightDiff.files.map(summarizeDiffFile), [rightDiff.files]);
  const leftPaths = useMemo(() => new Set(leftRows.map((file) => file.path)), [leftRows]);
  const rightPaths = useMemo(() => new Set(rightRows.map((file) => file.path)), [rightRows]);

  const projectNameFor = (workspace: Workspace | undefined) =>
    workspace ? projects.find((project) => project.id === workspace.projectId)?.name : undefined;

  const sides: Array<{
    key: SideKey;
    label: string;
    workspaceId: string;
    workspace: Workspace | undefined;
    diff: DiffLoad;
    rows: CompareFile[];
    otherPaths: Set<string>;
    onlyLabel: string;
    onPick?: (id: string) => void;
    onRetry: () => void;
  }> = [
    {
      key: "left",
      label: "Left",
      workspaceId: leftWorkspaceId,
      workspace: leftWorkspace,
      diff: leftDiff,
      rows: leftRows,
      otherPaths: rightPaths,
      onlyLabel: "only left",
      onPick: onPickLeft,
      onRetry: () => setLeftReload((token) => token + 1),
    },
    {
      key: "right",
      label: "Right",
      workspaceId: rightWorkspaceId,
      workspace: rightWorkspace,
      diff: rightDiff,
      rows: rightRows,
      otherPaths: leftPaths,
      onlyLabel: "only right",
      onPick: onPickRight,
      onRetry: () => setRightReload((token) => token + 1),
    },
  ];

  return (
    <div data-testid="workspace-compare" className="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <PageHeader
        eyebrow="Review"
        title="Compare workspaces"
        meta="Left vs right · same project"
        actions={
          <Button variant="outline" size="sm" onClick={onClose} className="gap-1.5">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back
          </Button>
        }
      />

      <div className="grid gap-3 min-[1000px]:grid-cols-2">
        {sides.map((side) => {
          const projectName = projectNameFor(side.workspace);
          return (
            <ConsoleCard key={side.key} className="flex flex-col gap-2 p-3">
              <label
                htmlFor={`${idBase}-${side.key}`}
                className="font-mono text-micro uppercase tracking-[0.14em] text-subtle-foreground"
              >
                {side.label} workspace
              </label>
              <select
                id={`${idBase}-${side.key}`}
                value={side.workspaceId}
                onChange={(event) => side.onPick?.(event.target.value)}
                className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground outline-none focus-ring"
              >
                {!side.workspace && (
                  <option value={side.workspaceId}>{side.label} workspace not found</option>
                )}
                {pairWorkspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
              <p className="truncate font-mono text-xs text-subtle-foreground">
                {side.workspace ? `${projectName ?? "Unknown project"} · ${side.workspace.folder}` : "Pick a workspace to compare."}
              </p>
            </ConsoleCard>
          );
        })}
      </div>

      <ConsoleCard className="flex flex-wrap items-center justify-between gap-3 px-3 py-2" data-testid="compare-summary">
        {bothReady ? (
          <>
            <div data-testid="compare-summary-left" className="flex items-center gap-2 font-mono text-xs">
              <span className="text-subtle-foreground">Left</span>
              <span className="text-foreground">{summary.left.files} files</span>
              <span className="text-pulse">+{summary.left.added}</span>
              <span className="text-destructive">-{summary.left.removed}</span>
            </div>
            <span className="font-mono text-micro uppercase tracking-[0.14em] text-faint-foreground">vs</span>
            <div data-testid="compare-summary-right" className="flex items-center gap-2 font-mono text-xs">
              <span className="text-subtle-foreground">Right</span>
              <span className="text-foreground">{summary.right.files} files</span>
              <span className="text-pulse">+{summary.right.added}</span>
              <span className="text-destructive">-{summary.right.removed}</span>
            </div>
            <span data-testid="compare-summary-shared" className="font-mono text-xs text-subtle-foreground">
              {summary.shared} shared · {summary.changed} changed
            </span>
          </>
        ) : (
          <span className="font-mono text-xs text-subtle-foreground">Waiting for both workspaces to load diffs…</span>
        )}
      </ConsoleCard>

      <div className="grid min-h-0 flex-1 gap-3 min-[1000px]:grid-cols-2">
        {sides.map((side) => {
          const totals = totalOf(side.rows);
          return (
            <ConsoleCard key={side.key} className="flex min-h-0 flex-col">
              <ConsoleCardHeader label={`${side.label} · ${side.workspace?.name ?? "No workspace"}`} className="flex shrink-0 items-center justify-between">
                <DiffStatCounts added={totals.added} removed={totals.removed} />
              </ConsoleCardHeader>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {side.diff.files.untrackedError && (
                  <AsyncStatusIndicator status="error" error={side.diff.files.untrackedError} subject="untracked files" onRetry={side.onRetry} />
                )}
                {side.diff.status === "loading" ? (
                  <LoadingState label="Loading diff…" />
                ) : side.diff.status === "error" ? (
                  <AsyncStatusIndicator status="error" error={side.diff.error} subject="diff" onRetry={side.onRetry} />
                ) : !side.workspace ? (
                  <EmptyState title="Workspace not found." description="Pick another workspace for this side." />
                ) : side.rows.length === 0 ? side.diff.files.untrackedError ? null : (
                  <EmptyState title="No changes in this workspace." />
                ) : (
                  <ul aria-label={`${side.label} workspace files`} className="flex flex-col">
                    {side.rows.map((file) => (
                      <li
                        key={file.path}
                        className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto_auto] items-center gap-2 border-b border-border px-3 py-1.5 last:border-b-0"
                      >
                        <GitStatusChip status={file.status} className="justify-self-start" />
                        <span className="min-w-0 truncate font-mono text-xs text-foreground" title={file.path}>{file.path}</span>
                        <DiffStatCounts added={file.added} removed={file.removed} className="shrink-0" />
                        {bothComplete && !side.otherPaths.has(file.path) ? (
                          <span className="shrink-0 font-mono text-micro uppercase tracking-[0.14em] text-faint-foreground">
                            {side.onlyLabel}
                          </span>
                        ) : <span aria-hidden="true" />}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </ConsoleCard>
          );
        })}
      </div>

      <ConsoleCard className="flex shrink-0 flex-col">
        <ConsoleCardHeader label="Shared files" className="flex items-center justify-between">
          <span data-testid="compare-shared-count" className="font-mono text-xs text-subtle-foreground">
            {bothReady ? `${summary.shared} shared · ${summary.changed} changed` : "Waiting for both sides"}
          </span>
        </ConsoleCardHeader>
        {bothReady && sharedChanged.length === 0 ? (
          <p className="px-3 py-2 font-mono text-xs text-subtle-foreground">No shared files with differing stats.</p>
        ) : sharedChanged.length > 0 ? (
          <ul aria-label="Shared files with differing stats" className="flex flex-col">
            {sharedChanged.map((file: ComparedFile) => {
              const left = file.left;
              const right = file.right;
              if (!left || !right) return null;
              return (
                <li
                  key={file.path}
                  className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto_auto_auto] items-center gap-2 border-b border-border px-3 py-1.5 last:border-b-0"
                >
                  <GitStatusChip status={left.status} className="justify-self-start" />
                  <span className="min-w-0 truncate font-mono text-xs text-foreground" title={file.path}>{file.path}</span>
                  <span className="font-mono text-xs text-subtle-foreground" data-testid={`compare-left-stat-${file.path}`}>
                    +{left.added} -{left.removed}
                  </span>
                  <span className="font-mono text-xs text-subtle-foreground" data-testid={`compare-right-stat-${file.path}`}>
                    +{right.added} -{right.removed}
                  </span>
                  <span className="font-mono text-xs text-foreground" data-testid={`compare-delta-${file.path}`}>
                    ± {signed(file.delta.added)} / {signed(file.delta.removed)}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </ConsoleCard>
    </div>
  );
}
