import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CompareFileRow } from "@/components/molecules/CompareFileRow";
import { CompareSideStatus } from "@/components/molecules/CompareSideStatus";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { PageHeader } from "@/components/molecules/PageHeader";
import { CompareFileDialog } from "@/components/organisms/CompareFileDialog";
import { Button } from "@/components/ui/button";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { readGitDiff, readRemoteGitDiff, type GitDiff } from "@/lib/gitDiff";
import { readGitRepoInfo } from "@/lib/gitRepoInfo";
import { cn } from "@/lib/utils";
import {
  compareSummary,
  compareWorkspaceFiles,
  hasStatsDelta,
  summarizeDiffFile,
  type CompareFile,
  type CompareMatch,
  type DiffLoad,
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

const MATCH_LABEL: Record<CompareMatch, string> = {
  identical: "identical",
  different: "different",
  unknown: "not compared",
};

const MATCH_VERDICT: Record<CompareMatch, string> = {
  identical: "Identical: the file has the same content in both workspaces.",
  different: "Different: the file does not have the same content in both workspaces.",
  unknown: "Not compared: the whole content could not be read on both sides.",
};

// A diff is empty, not an error, for a folder that is missing or not a repository.
async function readComparedDiff(folder: string, host: string | undefined): Promise<GitDiff> {
  const files = await (host ? readRemoteGitDiff(host, folder, "all") : readGitDiff(folder, "all"));
  if (files.length === 0 && !files.untrackedError && !(await readGitRepoInfo(folder, host)).isRepo) {
    throw new Error("Not a git repository.");
  }
  return files;
}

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

    readComparedDiff(folder, host)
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
  const [openPath, setOpenPath] = useState<string | null>(null);
  const openedRowRef = useRef<HTMLButtonElement | null>(null);

  const leftWorkspace = workspaces.find((workspace) => workspace.id === leftWorkspaceId);
  const rightWorkspace = workspaces.find((workspace) => workspace.id === rightWorkspaceId);
  const leftDiff = useWorkspaceDiff(leftWorkspace, leftReload);
  const rightDiff = useWorkspaceDiff(rightWorkspace, rightReload);

  const bothReady = leftDiff.status === "ready" && rightDiff.status === "ready";
  // An untracked file missing from one side would read as "only" on the other.
  const bothComplete = bothReady && !leftDiff.files.untrackedError && !rightDiff.files.untrackedError;
  const leftRows = useMemo(() => leftDiff.files.map(summarizeDiffFile), [leftDiff.files]);
  const rightRows = useMemo(() => rightDiff.files.map(summarizeDiffFile), [rightDiff.files]);
  const comparison = useMemo(() => compareWorkspaceFiles(leftRows, rightRows), [leftRows, rightRows]);
  const summary = useMemo(() => compareSummary(comparison), [comparison]);
  const sharedNotIdentical = useMemo(() => comparison.both.filter((file) => file.match !== "identical"), [comparison]);
  const matchByPath = useMemo(() => new Map(comparison.both.map((file) => [file.path, file.match])), [comparison]);

  // Both pickers offer only the pair's project: the copy promises a
  // same-project comparison, so the selection must not be able to break it.
  const pairProjectId = leftWorkspace?.projectId ?? rightWorkspace?.projectId;
  const pairWorkspaces = useMemo(
    () => workspaces.filter((workspace) => !pairProjectId || workspace.projectId === pairProjectId),
    [workspaces, pairProjectId],
  );

  const projectNameFor = (workspace: Workspace | undefined) =>
    workspace ? projects.find((project) => project.id === workspace.projectId)?.name : undefined;

  const sides: Array<{
    key: SideKey;
    label: string;
    workspaceId: string;
    workspace: Workspace | undefined;
    diff: DiffLoad;
    rows: CompareFile[];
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
      onlyLabel: "only right",
      onPick: onPickRight,
      onRetry: () => setRightReload((token) => token + 1),
    },
  ];

  const failedSide = sides.find((side) => side.diff.status === "error");
  const pendingText = failedSide
    ? `Nothing compared: the ${failedSide.key} diff could not load.`
    : sides.some((side) => !side.workspace)
      ? "Nothing compared: pick a workspace for each side."
      : "Waiting for both workspaces to load diffs…";
  const sharedText = [
    `${summary.shared} shared`,
    `${summary.identical} identical`,
    `${summary.different} different`,
    ...(summary.unknown > 0 ? [`${summary.unknown} not compared`] : []),
  ].join(" · ");

  function openFile(path: string, row: HTMLButtonElement) {
    openedRowRef.current = row;
    setOpenPath(path);
  }

  function labelFor(path: string, onlyLabel: string): string {
    const match = matchByPath.get(path);
    if (match) return MATCH_LABEL[match];
    return bothComplete ? onlyLabel : MATCH_LABEL.unknown;
  }

  function verdictFor(path: string): string {
    if (!bothReady) return pendingText;
    const match = matchByPath.get(path);
    if (match) return MATCH_VERDICT[match];
    if (!bothComplete) return MATCH_VERDICT.unknown;
    return `Changed only in the ${leftRows.some((file) => file.path === path) ? "left" : "right"} workspace.`;
  }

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
              {sharedText}
            </span>
          </>
        ) : (
          <span className="font-mono text-xs text-subtle-foreground">{pendingText}</span>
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
                <CompareSideStatus hasWorkspace={!!side.workspace} diff={side.diff} onRetry={side.onRetry}>
                  {side.rows.length === 0 ? (
                    !side.diff.files.untrackedError && <EmptyState title="No changes in this workspace." />
                  ) : (
                    <ul aria-label={`${side.label} workspace files`} className="flex flex-col">
                      {side.rows.map((file) => (
                        <CompareFileRow
                          key={file.path}
                          path={file.path}
                          status={file.status}
                          onOpen={(row) => openFile(file.path, row)}
                          className="grid-cols-[1.25rem_minmax(0,1fr)_auto_auto]"
                        >
                          <DiffStatCounts added={file.added} removed={file.removed} className="shrink-0" />
                          {bothReady && (
                            <span className="col-start-4 shrink-0 font-mono text-micro uppercase tracking-[0.14em] text-faint-foreground">
                              {labelFor(file.path, side.onlyLabel)}
                            </span>
                          )}
                        </CompareFileRow>
                      ))}
                    </ul>
                  )}
                </CompareSideStatus>
              </div>
            </ConsoleCard>
          );
        })}
      </div>

      <ConsoleCard className="flex shrink-0 flex-col">
        <ConsoleCardHeader label="Shared files" className="flex items-center justify-between">
          <span data-testid="compare-shared-count" className="font-mono text-xs text-subtle-foreground">
            {bothReady ? sharedText : pendingText}
          </span>
        </ConsoleCardHeader>
        {bothReady && sharedNotIdentical.length === 0 ? (
          <p className="px-3 py-2 font-mono text-xs text-subtle-foreground">
            {summary.shared > 0
              ? "Every shared file is identical."
              : bothComplete
                ? "No file is changed on both sides."
                : "No shared file found, but some untracked files could not be read."}
          </p>
        ) : sharedNotIdentical.length > 0 ? (
          <ul aria-label="Shared files that are not identical" className={cn("flex flex-col", SCROLLABLE_LIST)}>
            {sharedNotIdentical.map((file) => {
              const { left, right } = file;
              if (!left || !right) return null;
              return (
                <CompareFileRow
                  key={file.path}
                  path={file.path}
                  status={left.status}
                  onOpen={(row) => openFile(file.path, row)}
                  className="grid-cols-[1.25rem_minmax(0,1fr)_auto_auto_auto]"
                >
                  <span className="font-mono text-xs text-subtle-foreground" data-testid={`compare-left-stat-${file.path}`}>
                    +{left.added} -{left.removed}
                  </span>
                  <span className="font-mono text-xs text-subtle-foreground" data-testid={`compare-right-stat-${file.path}`}>
                    +{right.added} -{right.removed}
                  </span>
                  <span className="font-mono text-xs text-foreground" data-testid={`compare-delta-${file.path}`}>
                    {file.match === "unknown"
                      ? MATCH_LABEL.unknown
                      : hasStatsDelta(file)
                        ? `± ${signed(file.delta.added)} / ${signed(file.delta.removed)}`
                        : "same line counts"}
                  </span>
                </CompareFileRow>
              );
            })}
          </ul>
        ) : null}
      </ConsoleCard>

      {openPath !== null && (
        <CompareFileDialog
          path={openPath}
          verdict={verdictFor(openPath)}
          sides={sides.map((side) => ({
            key: side.key,
            title: `${side.label} · ${side.workspace?.name ?? "No workspace"}`,
            hasWorkspace: !!side.workspace,
            diff: side.diff,
            onRetry: side.onRetry,
          }))}
          onClose={() => setOpenPath(null)}
          onRestoreFocus={() => openedRowRef.current?.focus()}
        />
      )}
    </div>
  );
}
