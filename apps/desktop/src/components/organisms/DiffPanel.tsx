import { useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { computeDiffStat, type DiffScope, type FileDiff } from "@/lib/gitDiff";
import type { SectionState } from "@/components/WorkspacePanel";
import { CommitBox } from "@/components/molecules/CommitBox";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { DiffHunkList } from "@/components/molecules/DiffHunkList";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { IconButton } from "@/components/atoms/IconButton";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { Skeleton } from "@/components/ui/skeleton";
import { formatRelativeTime } from "@/lib/time";
import { useElementWidth } from "@/lib/useElementWidth";

// Below this, a split view's two code columns (plus the file list) truncate
// every line — force unified rendering and disable the toggle rather than
// let the mode render as unusable garbage.
const SPLIT_MIN_WIDTH = 700;
const FILE_LIST_MIN_WIDTH = 180;
const FILE_LIST_MAX_WIDTH = 240;
const FILE_LIST_DEFAULT_WIDTH = 210;

type Props = {
  files: FileDiff[] | null;
  status: SectionState<FileDiff[]>["status"];
  error: string | null;
  scope: DiffScope;
  onScopeChange: (scope: DiffScope) => void;
  updatedAt: number | null;
  onRefresh: () => void;
  // Only true for a user-triggered refresh, not the background poll/watcher
  // refetches that also drive `status` through "loading" — disabling the
  // button on those would grey it out and steal keyboard focus every few
  // seconds on a remote workspace even though the user never touched it (#408).
  refreshing?: boolean;
  onOpenFile?: (path: string) => void;
  selectRequest?: { path: string; token: number } | null;
  onToggleStage?: (file: FileDiff) => void;
  hasStagedChanges?: boolean;
  onCommit?: (summary: string, body?: string) => Promise<void>;
  // Remounts the commit box (clearing its draft summary/body) when the
  // workspace root changes — otherwise a message typed for one repo would
  // survive a switch to another and could be committed there instead.
  commitBoxKey?: string;
};

const SCOPE_OPTIONS = ["all", "staged", "unstaged"] as const;
const SCOPE_LABELS: Record<DiffScope, string> = { all: "All", staged: "Staged", unstaged: "Unstaged" };

export function DiffPanel({ files, status, error, scope, onScopeChange, updatedAt, onRefresh, refreshing = false, onOpenFile, selectRequest, onToggleStage, hasStagedChanges = false, onCommit, commitBoxKey }: Props) {
  const list = useMemo(() => files ?? [], [files]);
  const [selectedPath, setSelectedPath] = useState<string | null>(list[0]?.path ?? null);
  const [layout, setLayout] = useState<"unified" | "split">("unified");
  const [fileListWidth, setFileListWidth] = useState(FILE_LIST_DEFAULT_WIDTH);
  const [contentRef, contentWidth] = useElementWidth<HTMLDivElement>();
  // A width of exactly 0 means the content area is hidden (e.g. a background
  // tab) rather than genuinely too narrow — treat it like "unmeasured" so
  // switching tabs doesn't flash split into disabled for a frame.
  const isTooNarrowForSplit = contentWidth !== null && contentWidth > 0 && contentWidth < SPLIT_MIN_WIDTH;
  const effectiveLayout = isTooNarrowForSplit ? "unified" : layout;

  useEffect(() => {
    if (!list.some((f) => f.path === selectedPath)) {
      setSelectedPath(list[0]?.path ?? null);
    }
  }, [list, selectedPath]);

  // Selecting a file from outside (e.g. the explorer's "Show diff" action) is
  // a request keyed by `token`. It retries across renders rather than firing
  // once on token change, because the list on screen when the request arrives
  // is essentially always stale for it: `jumpToDiff` sets the scope, the tab,
  // and this request all in the same commit, and per React's child-before-
  // parent effect order, this effect runs before the *parent* effect that
  // actually kicks off the new fetch. So "not found in the list/status I see
  // when the request first arrives" must never be read as "give up" — only a
  // *settlement that happens after arrival* is a real answer:
  //   - a new `files` array identity landing (the parent reuses the previous
  //     array by reference while a refetch is in flight — see
  //     WorkspacePanel's `data: prev.data` — so a fresh identity means a
  //     fetch actually completed since this request arrived), or
  //   - the fetch erroring *after* having been observed in flight (`status`
  //     passing through "loading") since the request arrived — an error
  //     already in progress when the request arrives is just as stale as an
  //     old file list and must wait for the request's own fetch, not the
  //     leftover one.
  // `resolvedToken`/`pendingSelect` are both cleared whenever the parent
  // retracts the request (selectRequest becomes null, e.g. on a workspace
  // switch) so a *new* request never inherits a stale ref from an unrelated
  // jump that reused the same token number.
  const resolvedToken = useRef<number | null>(null);
  const pendingSelect = useRef<{ token: number; seenFiles: FileDiff[] | null; sawLoading: boolean } | null>(null);
  useEffect(() => {
    if (!selectRequest) {
      resolvedToken.current = null;
      pendingSelect.current = null;
      return;
    }
    if (resolvedToken.current === selectRequest.token) return;

    if (pendingSelect.current?.token !== selectRequest.token) {
      pendingSelect.current = { token: selectRequest.token, seenFiles: files, sawLoading: false };
    }
    if (status === "loading") pendingSelect.current.sawLoading = true;

    if (list.some((f) => f.path === selectRequest.path)) {
      resolvedToken.current = selectRequest.token;
      pendingSelect.current = null;
      setSelectedPath(selectRequest.path);
      return;
    }

    const freshFetchLanded = files !== null && files !== pendingSelect.current.seenFiles;
    const freshFetchErrored = status === "error" && pendingSelect.current.sawLoading;
    if (freshFetchLanded || freshFetchErrored) {
      resolvedToken.current = selectRequest.token;
      pendingSelect.current = null;
    }
  }, [files, status, selectRequest, list]);

  const selected = list.find((f) => f.path === selectedPath) ?? list[0];
  const stats = useMemo(() => list.map((file) => ({ file, stat: computeDiffStat(file) })), [list]);
  const totals = useMemo(
    () =>
      stats.reduce(
        (acc, { stat }) => ({ added: acc.added + stat.added, removed: acc.removed + stat.removed }),
        { added: 0, removed: 0 },
      ),
    [stats],
  );
  // Keyed off `error` rather than `status` so a repeat fetch (poll/manual refresh)
  // after a known error still shows the error — not the loading
  // skeleton — while `status` itself is free to go back to "loading" and disable
  // the refresh button for the duration of the retry.
  const hasError = files === null && error !== null;
  const isLoading = files === null && !hasError;

  // formatRelativeTime is only recomputed on render, and local workspaces don't
  // poll (they only refetch on an actual git change) — without this tick, "Updated
  // just now" would keep reading "just now" indefinitely instead of aging.
  const [, forceTick] = useState(0);
  useEffect(() => {
    if (updatedAt === null) return;
    const interval = setInterval(() => forceTick((t) => t + 1), 30000);
    return () => clearInterval(interval);
  }, [updatedAt]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <IconButton icon={RefreshCw} label="Refresh diff" size="sm" onClick={onRefresh} disabled={refreshing} />
          {updatedAt !== null && (
            <span className="font-mono text-micro text-subtle-foreground">Updated {formatRelativeTime(updatedAt)}</span>
          )}
        </div>
        <SegmentedControl value={scope} options={SCOPE_OPTIONS} onChange={onScopeChange} labels={SCOPE_LABELS} />
      </div>
      {isLoading ? (
        <div className="flex flex-col gap-1.5" role="status" aria-label="Loading diff">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      ) : hasError ? (
        <AsyncStatusIndicator status="error" error={error} onRetry={onRefresh} retryDisabled={refreshing} subject="diff" />
      ) : list.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4">
          <p className="text-center font-mono text-micro text-subtle-foreground">No changes.</p>
        </div>
      ) : (
        <div ref={contentRef} className="flex min-h-0 flex-1 gap-1">
          <ConsoleCard data-testid="diff-file-list" className="flex shrink-0 flex-col" style={{ width: fileListWidth }}>
            <ConsoleCardHeader className="flex shrink-0 items-center justify-between" label="Files">
              <DiffStatCounts added={totals.added} removed={totals.removed} data-testid="diff-total-stat" />
            </ConsoleCardHeader>
            <div className="flex flex-col overflow-y-auto">
              {stats.map(({ file, stat }) => (
                <DiffFileListItem
                  key={file.path}
                  path={file.path}
                  status={file.status}
                  selected={file.path === selected.path}
                  onSelect={() => setSelectedPath(file.path)}
                  onOpenFile={onOpenFile ? () => onOpenFile(file.path) : undefined}
                  added={stat.added}
                  removed={stat.removed}
                  staged={file.staged}
                  onToggleStage={onToggleStage ? () => onToggleStage(file) : undefined}
                />
              ))}
            </div>
          </ConsoleCard>
          <ResizeHandle
            onResize={(delta) =>
              setFileListWidth((w) => Math.max(FILE_LIST_MIN_WIDTH, Math.min(FILE_LIST_MAX_WIDTH, w + delta)))
            }
            value={fileListWidth}
            min={FILE_LIST_MIN_WIDTH}
            max={FILE_LIST_MAX_WIDTH}
          />
          <ConsoleCard className="flex min-w-0 flex-1 flex-col">
            <ConsoleCardHeader className="flex shrink-0 justify-end">
              <SegmentedControl
                value={effectiveLayout}
                options={["unified", "split"]}
                onChange={setLayout}
                disabledOptions={isTooNarrowForSplit ? ["split"] : undefined}
                disabledReason="Panel too narrow for split view"
              />
            </ConsoleCardHeader>
            {selected.hunks.length === 0 ? (
              <div className="flex-1 overflow-y-auto">
                <p className="px-4 py-3 font-mono text-micro text-subtle-foreground">No hunks (rename only).</p>
              </div>
            ) : (
              <DiffHunkList hunks={selected.hunks} layout={effectiveLayout} path={selected.path} />
            )}
          </ConsoleCard>
        </div>
      )}
      {onCommit && <CommitBox key={commitBoxKey} disabled={!hasStagedChanges} onCommit={onCommit} />}
    </div>
  );
}
