import { useId, useMemo, useRef, useState } from "react";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { EmptyState } from "@/components/atoms/EmptyState";
import { CompareFileRow } from "@/components/molecules/CompareFileRow";
import { CompareSideStatus } from "@/components/molecules/CompareSideStatus";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { PageFrame } from "@/components/molecules/PageFrame";
import { PageHeader } from "@/components/molecules/PageHeader";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { CompareFileDialog } from "@/components/organisms/CompareFileDialog";
import { SCROLLABLE_LIST } from "@/lib/consoleStyles";
import { formatAdded, sumDiffStats } from "@/lib/gitDiff";
import { useFolderDiff } from "@/lib/useFolderDiff";
import { useSharedCommit } from "@/lib/useSharedCommit";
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
  /** The commit both branches share, when it is known. The page then starts on the Branch scope. */
  base?: string;
  onClose: () => void;
  onPickLeft?: (id: string) => void;
  onPickRight?: (id: string) => void;
};

type SideKey = "left" | "right";

const SCOPES = ["branch", "all"] as const;
const SCOPE_LABELS = { branch: "Branch", all: "All" };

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

function signed(value: number): string {
  return value > 0 ? `+${value}` : `${value}`;
}

export function WorkspaceCompare({ leftWorkspaceId, rightWorkspaceId, base: givenBase, onClose, onPickLeft, onPickRight }: Props) {
  const idBase = useId();
  const workspaces = useWorkspaces((s) => s.workspaces);
  const projects = useProjects((s) => s.projects);
  const [leftReload, setLeftReload] = useState(0);
  const [rightReload, setRightReload] = useState(0);
  const [openPath, setOpenPath] = useState<string | null>(null);
  const openedRowRef = useRef<HTMLButtonElement | null>(null);

  const leftWorkspace = workspaces.find((workspace) => workspace.id === leftWorkspaceId);
  const rightWorkspace = workspaces.find((workspace) => workspace.id === rightWorkspaceId);
  const [scope, setScope] = useState<(typeof SCOPES)[number]>(givenBase ? "branch" : "all");
  const [commitReload, setCommitReload] = useState(0);
  const isBranch = scope === "branch";
  const { base, renamed, isMissing, error: commitError } = useSharedCommit(leftWorkspace, rightWorkspace, givenBase, {
    enabled: isBranch,
    reloadToken: commitReload,
  });
  // Without the shared commit, a side would show its uncommitted work as all of the branch's.
  const canRead = !isBranch || base !== undefined;
  const hasNoCommit = isMissing || commitError !== null;
  const leftDiff = useFolderDiff(canRead ? leftWorkspace?.folder : undefined, leftWorkspace?.remoteHost, leftReload, base);
  const rightDiff = useFolderDiff(canRead ? rightWorkspace?.folder : undefined, rightWorkspace?.remoteHost, rightReload, base);

  const bothReady = leftDiff.status === "ready" && rightDiff.status === "ready";
  // An untracked file missing from one side would read as "only" on the other.
  const bothComplete = bothReady && !leftDiff.files.untrackedError && !rightDiff.files.untrackedError;
  const leftRows = useMemo(() => leftDiff.files.map(summarizeDiffFile), [leftDiff.files]);
  const rightRows = useMemo(() => rightDiff.files.map(summarizeDiffFile), [rightDiff.files]);
  const comparison = useMemo(() => compareWorkspaceFiles(leftRows, rightRows, renamed), [leftRows, rightRows, renamed]);
  const summary = useMemo(() => compareSummary(comparison), [comparison]);
  const sharedNotIdentical = useMemo(() => comparison.both.filter((file) => file.match !== "identical"), [comparison]);
  const sharedByPath = useMemo(
    () => new Map(comparison.both.flatMap((file) => [[file.left?.path, file], [file.right?.path, file]] as const)),
    [comparison],
  );
  const openedFile = openPath === null ? undefined : sharedByPath.get(openPath);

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
  const pendingText = hasNoCommit
    ? "Nothing compared: no shared commit to count from."
    : failedSide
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
    const match = sharedByPath.get(path)?.match;
    if (match) return MATCH_LABEL[match];
    return bothComplete ? onlyLabel : MATCH_LABEL.unknown;
  }

  function verdictFor(path: string): string {
    if (!bothReady) return pendingText;
    const match = sharedByPath.get(path)?.match;
    if (match) return MATCH_VERDICT[match];
    if (!bothComplete) return MATCH_VERDICT.unknown;
    return `Changed only in the ${leftRows.some((file) => file.path === path) ? "left" : "right"} workspace.`;
  }

  return (
    <PageFrame onBack={onClose} data-testid="workspace-compare">
      <div className="flex flex-col gap-3">
      <PageHeader
        eyebrow="Review"
        title="Compare workspaces"
        meta={isBranch ? "Changes since the commit both branches share" : "Left vs right · same project · uncommitted changes"}
        actions={<SegmentedControl ariaLabel="Changes to compare" value={scope} options={SCOPES} labels={SCOPE_LABELS} onChange={setScope} />}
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
              <span className="text-pulse">{formatAdded(summary.left)}</span>
              <span className="text-destructive">-{summary.left.removed}</span>
            </div>
            <span className="font-mono text-micro uppercase tracking-[0.14em] text-faint-foreground">vs</span>
            <div data-testid="compare-summary-right" className="flex items-center gap-2 font-mono text-xs">
              <span className="text-subtle-foreground">Right</span>
              <span className="text-foreground">{summary.right.files} files</span>
              <span className="text-pulse">{formatAdded(summary.right)}</span>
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

      {commitError !== null && (
        <ConsoleCard>
          <AsyncStatusIndicator status="error" error={commitError} subject="the shared commit" onRetry={() => setCommitReload((token) => token + 1)} />
        </ConsoleCard>
      )}
      {isMissing && (
        <ConsoleCard>
          <EmptyState
            title="These workspaces share no commit."
            description="Branch compares two worktrees of one repository. To compare uncommitted changes, switch to All."
          />
        </ConsoleCard>
      )}
      {!hasNoCommit && (
      <div className="grid min-h-0 flex-1 gap-3 min-[1000px]:grid-cols-2">
        {sides.map((side) => {
          const totals = sumDiffStats(side.rows);
          return (
            <ConsoleCard key={side.key} className="flex min-h-0 flex-col">
              <ConsoleCardHeader label={`${side.label} · ${side.workspace?.name ?? "No workspace"}`} className="flex shrink-0 items-center justify-between">
                <DiffStatCounts {...totals} />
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
                          <DiffStatCounts added={file.added} removed={file.removed} atLeast={file.atLeast} className="shrink-0" />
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
      )}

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
                    {formatAdded(left)} -{left.removed}
                  </span>
                  <span className="font-mono text-xs text-subtle-foreground" data-testid={`compare-right-stat-${file.path}`}>
                    {formatAdded(right)} -{right.removed}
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
          sinceSharedCommit={isBranch}
          verdict={verdictFor(openPath)}
          sides={sides.map((side) => ({
            key: side.key,
            title: `${side.label} · ${side.workspace?.name ?? "No workspace"}`,
            path: openedFile?.[side.key]?.path,
            hasWorkspace: !!side.workspace,
            diff: side.diff,
            onRetry: side.onRetry,
          }))}
          onClose={() => setOpenPath(null)}
          onRestoreFocus={() => openedRowRef.current?.focus()}
        />
      )}
      </div>
    </PageFrame>
  );
}
