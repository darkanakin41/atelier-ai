import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { ClipboardCopy, GitCompare, ListMinus, ListPlus, Maximize2, MessageSquare, Minimize2, RefreshCw, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { computeDiffStat, formatAdded, STAGE_ACTION_LABEL, STAGE_STATE_LABEL, stageActionOf, stageStateOf, sumDiffStats, TRUNCATED_NOTE, type DiffScope, type DiffStat, type FileDiff, type GitDiff, type ReviewScope } from "@/lib/gitDiff";
import {
  anchorAt,
  EMPTY_REVIEW,
  isReviewable,
  isReviewed,
  placeComment,
  reviewedMark,
  type CodeAnchor,
  type PlacedComment,
  type ReviewComment,
} from "@/lib/diffReview";
import { isUncommitted, type BranchReview } from "@/lib/branchReview";
import type { SharedFileView } from "@/lib/sharedChanges";
import { useDiffReviews } from "@/store/diffReviews";
import { splitPath } from "@/lib/basename";
import { copyText } from "@/lib/terminalClipboard";
import type { SectionState } from "@/lib/useReviewScope";
import { CommitBox } from "@/components/molecules/CommitBox";
import { DiffFileListItem } from "@/components/molecules/DiffFileListItem";
import { BranchBasePicker } from "@/components/organisms/BranchBasePicker";
import { BranchScopeBar } from "@/components/organisms/BranchScopeBar";
import { SharedFileNotices } from "@/components/organisms/SharedFileNotices";
import { DiffHunkList } from "@/components/molecules/DiffHunkList";
import { FinishWorktreeButton } from "@/components/molecules/FinishWorktreeButton";
import { SegmentedControl } from "@/components/molecules/SegmentedControl";
import { PanelHeader } from "@/components/molecules/PanelHeader";
import { ConsoleCard } from "@/components/atoms/ConsoleCard";
import { EmptyState } from "@/components/atoms/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { ConsoleCardHeader } from "@/components/atoms/ConsoleCardHeader";
import { DiffStatCounts } from "@/components/atoms/DiffStatCounts";
import { IconButton } from "@/components/atoms/IconButton";
import { Kbd } from "@/components/atoms/Kbd";
import { ResizeHandle } from "@/components/atoms/ResizeHandle";
import { FilePath } from "@/components/atoms/FilePath";
import { AsyncStatusIndicator } from "@/components/molecules/AsyncStatusIndicator";
import { formatRelativeTime } from "@/lib/time";
import { useElementWidth } from "@/lib/useElementWidth";
import { omitKey } from "@/lib/omitKey";
import { parseError } from "@/lib/error";
import { useConfirm } from "@/lib/useConfirm";

// Below this, a split view's two code columns (plus the file list) truncate
// every line — force unified rendering and disable the toggle rather than
// let the mode render as unusable garbage.
const SPLIT_MIN_WIDTH = 700;
// Below this, the file list leaves no room for code — swap it for a file
// select and give the diff the full panel width.
const NARROW_DIFF_WIDTH = 520;
const FILE_LIST_MIN_WIDTH = 180;
const FILE_LIST_MAX_WIDTH = 480;
// Until it is resized, the list grows with the panel, so that file names stay readable.
const FILE_LIST_DEFAULT_WIDTH = 420;
const FILE_LIST_DEFAULT_SHARE = 0.45;

type Props = {
  workspaceId: string;
  // Names the root on screen. Saved reviews are stored under it, so changing its
  // format orphans them. It also remounts the commit box, so a message typed for
  // one repo cannot be committed in another.
  rootKey: string;
  files: GitDiff | null;
  status: SectionState<FileDiff[]>["status"];
  error: string | null;
  onScopeChange: (scope: ReviewScope) => void;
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
  onStageAll?: () => void;
  onUnstageAll?: () => void;
  onDiscard?: (file: FileDiff) => void;
  hasStagedChanges?: boolean;
  onCommit?: (summary: string, body?: string) => Promise<void>;
  // Resolves once the brief has reached the agent session named by `reviewTarget`.
  onSendReview?: (brief: string) => Promise<void>;
  // Null when no agent session is running, which disables sending.
  reviewTarget?: string | null;
  // Commits to push, "unknown" when they cannot be counted, 0 when there are none.
  unpushed?: number | "unknown";
  branch?: string | null;
  committedSummary?: string | null;
  onPush?: () => Promise<void>;
  // Only for a linked worktree.
  onFinishWorktree?: () => void;
  // Review mode widens the whole panel, or covers the panes in a smaller window.
  // The toggle here is the explicit enter/exit affordance, so the change is never a surprise.
  reviewMode?: boolean;
  coversPanes?: boolean;
  onToggleReview?: () => void;
  sharedFiles?: SharedFileView[];
  // The project check, above the diff.
  check?: ReactNode;
} & (
  // Its rows have no stage state: staging, discarding and committing are left out of it.
  | { scope: "branch"; branchReview: BranchReview }
  | { scope: DiffScope; branchReview?: BranchReview }
);

const NOT_SHARED: SharedFileView[] = [];

const SCOPE_OPTIONS = ["branch", "all", "staged", "unstaged"] as const;
const SCOPE_LABELS: Record<ReviewScope, string> = { branch: "Branch", all: "All", staged: "Staged", unstaged: "Unstaged" };

type ReviewRow = DiffStat & { path: string; status: string; reviewable: boolean };

// An option cannot style its text, and a narrow select cuts the end of it.
function nameThenDirectory(path: string): string {
  const { name, directory } = splitPath(path);
  return directory ? `${name} · ${directory}` : name;
}

function reviewedLabel(rows: ReviewRow[], reviewed: Set<string>): string {
  const reviewable = rows.filter((row) => row.reviewable);
  return `${reviewable.filter((row) => reviewed.has(row.path)).length} of ${reviewable.length} reviewed`;
}

function scopeText(scope: ReviewScope, base: BranchReview["base"] | undefined): string {
  return scope === "branch" && base ? `everything on ${base.branch ?? "this commit"} since it left ${base.base}` : scope;
}

function buildReviewBrief(
  scope: string,
  rows: ReviewRow[],
  reviewed: Set<string>,
  notes: string,
  comments: PlacedComment[],
): string {
  const total = sumDiffStats(rows);
  const fileWord = rows.length === 1 ? "file" : "files";
  const trimmedNotes = notes.trim();
  const briefComments = [...comments].sort((a, b) =>
    a.comment.path === b.comment.path ? a.line - b.line : a.comment.path.localeCompare(b.comment.path),
  );
  return [
    `Review brief (scope: ${scope})`,
    `${rows.length} ${fileWord}, ${formatAdded(total)} -${total.removed}, ${reviewedLabel(rows, reviewed)}`,
    "",
    ...rows.map((row) => `${row.status} ${row.path} ${formatAdded(row)} -${row.removed}${reviewed.has(row.path) ? " [reviewed]" : ""}`),
    ...(briefComments.length ? ["", "Comments:", ...briefComments.map(({ comment, line, drift }) => `L${line} ${comment.path}${drift ? ` (${drift})` : ""}: ${comment.text}`)] : []),
    ...(trimmedNotes ? ["", "Notes:", trimmedNotes] : []),
  ].join("\n");
}

export function DiffPanel({ workspaceId, rootKey, files, status, error, scope, onScopeChange, branchReview, updatedAt, onRefresh, refreshing = false, onOpenFile, selectRequest, hasStagedChanges = false, onSendReview, reviewTarget = null, unpushed = 0, branch, committedSummary, onPush, onFinishWorktree, reviewMode = false, coversPanes = false, onToggleReview, sharedFiles = NOT_SHARED, check, ...workingTreeActions }: Props) {
  const isBranch = scope === "branch";
  const { onToggleStage, onStageAll, onUnstageAll, onDiscard, onCommit }: typeof workingTreeActions = isBranch ? {} : workingTreeActions;
  const shownBranch = isBranch ? branchReview : undefined;
  const branchBase = shownBranch?.base;
  const notCommitted = (file: FileDiff) => !!shownBranch && isUncommitted(file, shownBranch.uncommitted);
  const { confirm, confirmDialogJsx } = useConfirm();
  const list = useMemo(() => files ?? [], [files]);
  const [selectedPath, setSelectedPath] = useState<string | null>(list[0]?.path ?? null);
  const review = useDiffReviews((s) => s.reviews[workspaceId]?.[rootKey]) ?? EMPTY_REVIEW;
  const updateReview = useDiffReviews((s) => s.update);
  const reviewsLoaded = useDiffReviews((s) => s.loaded);
  const { notes, comments } = review;
  const reviewed = useMemo(
    () => new Set(list.filter((f) => isReviewed(f, scope, review.reviewed[f.path])).map((f) => f.path)),
    [list, scope, review.reviewed],
  );
  const placedComments = useMemo(() => comments.map((comment) => placeComment(comment, files, scope)), [comments, files, scope]);
  const [sentReview, setSentReview] = useState<{ target: string; reviewKey: string; notes: string; comments: ReviewComment[] } | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [commentTarget, setCommentTarget] = useState<(CodeAnchor & { path: string; line: number }) | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [layout, setLayout] = useState<"unified" | "split">("unified");
  const [resizedFileListWidth, setResizedFileListWidth] = useState<number | null>(null);
  const [contentRef, contentWidth] = useElementWidth<HTMLDivElement>();
  // A width of exactly 0 means the content area is hidden (e.g. a background
  // tab) rather than genuinely too narrow — treat it like "unmeasured" so
  // switching tabs doesn't flash split into disabled for a frame.
  const isTooNarrowForSplit = contentWidth !== null && contentWidth > 0 && contentWidth < SPLIT_MIN_WIDTH;
  const isNarrowDiff = contentWidth !== null && contentWidth > 0 && contentWidth < NARROW_DIFF_WIDTH;
  const fileListMaxWidth = Math.max(FILE_LIST_MIN_WIDTH, Math.min(FILE_LIST_MAX_WIDTH, (contentWidth || Infinity) / 2));
  const fileListWidth = Math.round(
    Math.min(fileListMaxWidth, resizedFileListWidth ?? Math.min(FILE_LIST_DEFAULT_WIDTH, (contentWidth || Infinity) * FILE_LIST_DEFAULT_SHARE)),
  );
  const effectiveLayout = isTooNarrowForSplit ? "unified" : layout;

  const reviewKey = `${workspaceId}:${rootKey}`;
  const selectionKey = useRef(reviewKey);
  useEffect(() => {
    if (files === null) {
      // Kept while another scope of the same root loads, as its list may have the file too.
      if (selectionKey.current !== reviewKey) setSelectedPath(null);
      selectionKey.current = reviewKey;
    } else if (!list.some((f) => f.path === selectedPath)) {
      setSelectedPath(list[0]?.path ?? null);
    }
  }, [files, list, selectedPath, reviewKey]);

  const previousReviewKey = useRef(reviewKey);
  useEffect(() => {
    if (previousReviewKey.current === reviewKey) return;
    previousReviewKey.current = reviewKey;
    setNotesOpen(false);
    setCommentTarget(null);
    setCommentDraft("");
  }, [reviewKey]);

  useEffect(() => {
    setCommentTarget(null);
    setCommentDraft("");
  }, [selectedPath]);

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
  //   - the fetch settling *after* having been observed in flight (`status`
  //     passing through "loading") since the request arrived: it keeps the
  //     same array when nothing changed, and an error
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
    const freshFetchSettled = status !== "loading" && pendingSelect.current.sawLoading;
    if (freshFetchLanded || freshFetchSettled) {
      resolvedToken.current = selectRequest.token;
      pendingSelect.current = null;
    }
  }, [files, status, selectRequest, list]);

  const selected = list.find((f) => f.path === selectedPath) ?? list[0];
  const stats = useMemo(() => list.map((file) => ({ file, stat: computeDiffStat(file) })), [list]);
  const sharedByPath = useMemo(() => {
    const byPath = new Map<string, SharedFileView[]>();
    for (const shared of sharedFiles) byPath.set(shared.path, [...(byPath.get(shared.path) ?? []), shared]);
    return byPath;
  }, [sharedFiles]);
  const sharedTag = (path: string) => {
    const shared = sharedByPath.get(path);
    if (!shared) return undefined;
    return { agents: new Set(shared.map((s) => s.pair.key)).size + 1, overlaps: shared.some((s) => s.file.overlaps) };
  };
  const fileItemsRef = useRef<HTMLDivElement>(null);
  const reviewRows = useMemo(
    () => stats.map(({ file, stat }) => ({ path: file.path, status: file.status, ...stat, reviewable: isReviewable(file) })),
    [stats],
  );
  const reviewedText = reviewedLabel(reviewRows, reviewed);
  const totals = useMemo(() => sumDiffStats(stats.map(({ stat }) => stat)), [stats]);
  // Keyed off `error` rather than `status` so a repeat fetch (poll/manual refresh)
  // after a known error still shows the error — not the loading
  // skeleton — while `status` itself is free to go back to "loading" and disable
  // the refresh button for the duration of the retry.
  const hasError = files === null && error !== null;
  const canStageAll = onStageAll && !isBranch && scope !== "staged" && list.some((f) => stageStateOf(f) !== "staged");
  const canUnstageAll = onUnstageAll && scope !== "unstaged" && list.some((f) => f.staged);

  const partlyStaged = list.filter((f) => f.partlyStaged).map((f) => f.path);

  const handleDiscard = async (file: FileDiff) => {
    const untracked = file.status === "?" || file.status === "A";
    const ok = await confirm({
      title: `Discard changes to ${file.path}?`,
      description: untracked
        ? "This file isn't in the last commit, so discarding deletes it. This can't be undone."
        : "Staged and unstaged changes are both reverted to the last commit. This can't be undone.",
      confirmLabel: "Discard",
      destructive: true,
    });
    if (ok) onDiscard?.(file);
  };

  const toggleReviewed = (file: FileDiff) => {
    const mark = reviewedMark(file, scope);
    if (mark === null) return;
    updateReview(workspaceId, rootKey, (current) => ({
      reviewed: reviewed.has(file.path)
        ? omitKey(current.reviewed, file.path)
        : { ...current.reviewed, [file.path]: mark },
    }));
  };

  const requestComment = (line: number) => {
    const anchor = selected && anchorAt(selected, line);
    if (!anchor) return;
    setCommentTarget({ ...anchor, path: selected.path, line });
    setCommentDraft("");
  };

  const cancelComment = () => {
    setCommentTarget(null);
    setCommentDraft("");
  };

  const saveComment = () => {
    if (!commentTarget) return;
    const text = commentDraft.trim();
    if (!text) return;
    const comment = { ...commentTarget, id: crypto.randomUUID(), text };
    updateReview(workspaceId, rootKey, (current) => ({ comments: [...current.comments, comment] }));
    cancelComment();
  };

  const removeComment = (id: string) => {
    updateReview(workspaceId, rootKey, (current) => ({
      comments: current.comments.filter((comment) => comment.id !== id),
    }));
  };

  const clearComments = () => {
    updateReview(workspaceId, rootKey, () => ({ comments: [] }));
    cancelComment();
  };

  const moveSelection = (delta: number) => {
    if (list.length === 0) return;
    const currentIndex = list.findIndex((f) => f.path === selectedPath);
    const from = currentIndex === -1 ? 0 : currentIndex;
    setSelectedPath(list[(from + delta + list.length) % list.length].path);
  };

  const handleListKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof HTMLElement) {
      const tag = event.target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target.isContentEditable) return;
    }
    if (event.key === "j" || event.key === "ArrowDown") moveSelection(1);
    else if (event.key === "k" || event.key === "ArrowUp") moveSelection(-1);
    else if (event.key === "Home" && list.length > 0) setSelectedPath(list[0].path);
    else if (event.key === "End" && list.length > 0) setSelectedPath(list[list.length - 1].path);
    else return;
    event.preventDefault();
  };

  const handleCopyBrief = () => {
    try {
      copyText(buildReviewBrief(scopeText(scope, branchBase), reviewRows, reviewed, notes, placedComments));
      toast.success("Review brief copied");
    } catch {
      toast.error("Couldn't copy review brief");
    }
  };

  const handleSendReview = async () => {
    if (!onSendReview || !reviewTarget) return;
    const brief = buildReviewBrief(scopeText(scope, branchBase), reviewRows, reviewed, notes, placedComments);
    try {
      await onSendReview(`Please review these changes before continuing:\n\n${brief}`);
      setSentReview({ target: reviewTarget, reviewKey, notes, comments });
      toast.success(`Review notes inserted into ${reviewTarget}`);
    } catch (e) {
      toast.error(parseError(e));
    }
  };

  // Removing a comment leaves nothing new to send, so what is left only has to
  // be a subset of what was sent.
  const reviewSent =
    sentReview !== null &&
    sentReview.reviewKey === reviewKey &&
    sentReview.notes === notes &&
    comments.every((comment) => sentReview.comments.includes(comment));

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
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 pt-3 pb-20">
      <PanelHeader title="Review">
        <IconButton icon={RefreshCw} label="Refresh diff" size="sm" onClick={onRefresh} disabled={refreshing} />
        {onToggleReview && (
          <button
            type="button"
            onClick={onToggleReview}
            aria-pressed={coversPanes ? undefined : reviewMode}
            className="flex h-6 items-center gap-1 rounded-sm border border-border px-1.5 font-mono text-xs text-subtle-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
          >
            {reviewMode ? <Minimize2 className="size-3" aria-hidden="true" /> : <Maximize2 className="size-3" aria-hidden="true" />}
            {reviewMode ? (coversPanes ? "Back to panes" : "Exit review") : "Review"}
          </button>
        )}
        {coversPanes && <Kbd>Esc</Kbd>}
        {onFinishWorktree && <FinishWorktreeButton onClick={onFinishWorktree} />}
        {list.length > 0 && (
          <IconButton icon={ClipboardCopy} label="Copy review brief" size="sm" onClick={handleCopyBrief} />
        )}
        {list.length > 0 && onSendReview && (
          <button
            type="button"
            onClick={() => void handleSendReview()}
            disabled={!reviewTarget}
            className="flex h-6 min-w-0 items-center gap-1 rounded-sm border border-border px-1.5 font-mono text-xs text-subtle-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring disabled:pointer-events-none disabled:opacity-50"
          >
            <Send className="size-3 shrink-0" aria-hidden="true" />
            <span className="max-w-40 truncate">{reviewTarget ? `Send notes to ${reviewTarget}` : "No agent to send notes to"}</span>
          </button>
        )}
        {reviewSent && (
          <span role="status" className="max-w-40 truncate font-mono text-xs text-subtle-foreground">
            Sent to {sentReview.target}
          </span>
        )}
        {list.length > 0 && (
          <button
            type="button"
            onClick={() => setNotesOpen((open) => !open)}
            aria-expanded={notesOpen}
            className="flex h-6 items-center gap-1 rounded-sm border border-border px-1.5 font-mono text-xs text-subtle-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
          >
            <MessageSquare className="size-3" aria-hidden="true" />
            Notes{notes.trim() ? " · 1" : ""}
          </button>
        )}
        {comments.length > 0 && (
          <>
            <span data-testid="diff-comment-count" className="font-mono text-xs text-subtle-foreground">
              {comments.length} {comments.length === 1 ? "comment" : "comments"}
            </span>
            <IconButton icon={Trash2} label="Clear comments" size="sm" onClick={clearComments} />
          </>
        )}
        {updatedAt !== null && (
          <span className="font-mono text-xs text-subtle-foreground">Updated {formatRelativeTime(updatedAt)}</span>
        )}
        <SegmentedControl value={scope} options={SCOPE_OPTIONS} onChange={onScopeChange} labels={SCOPE_LABELS} />
      </PanelHeader>
      {check}
      {commentTarget && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveComment();
          }}
          className="flex shrink-0 flex-col gap-1.5 rounded-md border border-border bg-surface-1 p-2"
        >
          <label htmlFor="diff-line-comment" className="font-mono text-xs text-subtle-foreground">
            Line {commentTarget.line} · {commentTarget.path}
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id="diff-line-comment"
              aria-label={`Comment on line ${commentTarget.line}`}
              value={commentDraft}
              onChange={(event) => setCommentDraft(event.target.value)}
              placeholder="Leave a review comment for the agent."
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground focus-ring"
            />
            <button
              type="submit"
              disabled={!commentDraft.trim()}
              className="h-6 rounded-sm border border-border px-1.5 font-mono text-xs text-foreground transition-colors hover:bg-surface-2 focus-ring disabled:opacity-40"
            >
              Save
            </button>
            <button
              type="button"
              onClick={cancelComment}
              className="h-6 rounded-sm border border-border px-1.5 font-mono text-xs text-subtle-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {comments.length > 0 && (
        <ul aria-label="Review comments" className="flex max-h-28 shrink-0 flex-col gap-1 overflow-y-auto rounded-md border border-border bg-surface-1 p-2">
          {placedComments.map(({ comment, line, drift }) => (
            <li key={comment.id} className="flex items-start gap-1.5 font-mono text-xs">
              <span className="shrink-0 text-subtle-foreground">
                L{line} {comment.path}:
              </span>
              {drift && <span className="shrink-0 text-signal-amber">{drift}</span>}
              {line !== comment.line && (
                <span className="shrink-0 text-subtle-foreground">moved from line {comment.line}</span>
              )}
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-foreground">{comment.text}</span>
              <IconButton
                icon={X}
                label={`Remove comment on line ${line} in ${comment.path}`}
                size="sm"
                onClick={() => removeComment(comment.id)}
              />
            </li>
          ))}
        </ul>
      )}
      {files?.untrackedError && (
        <AsyncStatusIndicator status="error" error={files.untrackedError} onRetry={onRefresh} retryDisabled={refreshing} subject="untracked files" />
      )}
      {shownBranch && <BranchScopeBar review={shownBranch} />}
      {shownBranch && branchBase && !branchBase.base ? (
        <EmptyState
          icon={GitCompare}
          title="Choose the branch this work started from."
          description={
            branchBase.branch
              ? `Branch then shows everything on ${branchBase.branch} since that point.`
              : "The choice is kept with a branch, so check one out first."
          }
          className="flex-1"
        >
          <BranchBasePicker folder={shownBranch.folder} remoteHost={shownBranch.remoteHost} branch={branchBase.branch} base={null} onChosen={shownBranch.onBaseChosen} />
        </EmptyState>
      ) : branchBase && !branchBase.commit ? (
        <EmptyState
          icon={GitCompare}
          title={`No commit is shared with ${branchBase.base}.`}
          description="Branch counts from the last commit that both have. Choose another base."
          className="flex-1"
        />
      ) : isLoading ? (
        <div className="flex min-h-0 flex-1 gap-1" role="status" aria-label="Loading diff">
          <span className="sr-only">Loading diff…</span>
          <div className="flex w-52 shrink-0 flex-col gap-2 border-r border-border p-3">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-3 w-full" />)}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
            {Array.from({ length: 9 }, (_, i) => (
              <Skeleton key={i} className={i % 3 === 0 ? "h-3 w-2/3" : "h-3 w-full"} />
            ))}
          </div>
        </div>
      ) : hasError ? (
        <AsyncStatusIndicator status="error" error={error} onRetry={onRefresh} retryDisabled={refreshing} subject="diff" />
      ) : list.length === 0 ? files?.untrackedError ? null : (
        <EmptyState
          icon={GitCompare}
          title="No changes."
          description={
            isBranch
              ? `Nothing here differs from where it left ${branchBase?.base}.`
              : scope === "all"
                ? "The working tree is clean. To see committed work, switch to Branch."
                : "The working tree is clean — commit or switch branches to see a diff."
          }
          action={{ label: "Refresh", onClick: onRefresh }}
          className="flex-1"
        />
      ) : (
        <div ref={contentRef} className="flex min-h-0 flex-1 flex-col gap-1">
          {isNarrowDiff && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface-1 px-2 py-1.5">
              <label htmlFor="diff-file-select" className="shrink-0 font-mono text-xs text-subtle-foreground">
                Files ({list.length})
              </label>
              <select
                id="diff-file-select"
                aria-label={`Select diff file (${list.length} files)`}
                value={selected?.path ?? ""}
                onChange={(event) => setSelectedPath(event.target.value)}
                className="min-w-0 flex-1 rounded-sm border border-border bg-background px-1.5 py-1 font-mono text-xs text-foreground outline-none focus-ring"
              >
                {stats.map(({ file, stat }) => {
                  const shared = sharedTag(file.path);
                  return (
                    <option key={file.path} value={file.path}>
                      {nameThenDirectory(file.path)} ({formatAdded(stat)} −{stat.removed}){shared && ` · ${shared.agents} agents`}{notCommitted(file) && " · not committed"}
                    </option>
                  );
                })}
              </select>
              <DiffStatCounts {...totals} data-testid="diff-total-stat" />
              {canStageAll && <IconButton icon={ListPlus} label="Stage all" size="sm" onClick={onStageAll} />}
              {canUnstageAll && <IconButton icon={ListMinus} label="Unstage all" size="sm" onClick={onUnstageAll} />}
            </div>
          )}
          <div className="flex min-h-0 flex-1 gap-1">
            {!isNarrowDiff && (
              <>
                <ConsoleCard data-testid="diff-file-list" className="flex shrink-0 flex-col" style={{ width: fileListWidth }}>
                  <ConsoleCardHeader className="flex shrink-0 items-center justify-between gap-1" label="Files">
                    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
                      <span className="min-w-0 truncate font-mono text-xs text-subtle-foreground" data-testid="diff-reviewed-count">
                        {reviewedText}
                      </span>
                      <DiffStatCounts {...totals} className="min-w-0 truncate" data-testid="diff-total-stat" />
                      {canStageAll && <IconButton icon={ListPlus} label="Stage all" size="sm" onClick={onStageAll} />}
                      {canUnstageAll && <IconButton icon={ListMinus} label="Unstage all" size="sm" onClick={onUnstageAll} />}
                    </div>
                  </ConsoleCardHeader>
                  {/* Arrow-key/j-k navigation lives on this scroll container so it
                      also works when focus sits on a row's own buttons; the container
                      itself is a single tab stop rather than the right ARIA widget
                      (a listbox would need per-row option roles). */}
                  {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
                  <div
                    ref={fileItemsRef}
                    data-testid="diff-file-items"
                    role="group"
                    aria-label="Diff files"
                    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                    tabIndex={0}
                    onKeyDown={handleListKeyDown}
                    className="focus-ring flex flex-col overflow-y-auto"
                  >
                    {stats.map(({ file, stat }) => (
                      <DiffFileListItem
                        key={file.path}
                        path={file.path}
                        status={file.status}
                        selected={file.path === selected.path}
                        onSelect={() => setSelectedPath(file.path)}
                        onOpenFile={onOpenFile ? () => onOpenFile(file.path) : undefined}
                        {...stat}
                        stageState={stageStateOf(file)}
                        stageAction={isBranch ? undefined : stageActionOf(file, scope)}
                        onToggleStage={onToggleStage ? () => onToggleStage(file) : undefined}
                        // A rename's old path isn't in the list, so discarding only the new
                        // path would delete it while leaving the old one deleted too.
                        onDiscard={onDiscard && file.status !== "R" ? () => void handleDiscard(file) : undefined}
                        reviewed={reviewed.has(file.path)}
                        onToggleReviewed={isReviewable(file) ? () => toggleReviewed(file) : undefined}
                        notCommitted={notCommitted(file)}
                        shared={sharedTag(file.path)}
                      />
                    ))}
                  </div>
                </ConsoleCard>
                <ResizeHandle
                  label="Resize file list"
                  onResize={(delta) =>
                    setResizedFileListWidth((w) =>
                      Math.max(FILE_LIST_MIN_WIDTH, Math.min(fileListMaxWidth, Math.min(w ?? fileListWidth, fileListMaxWidth) + delta)),
                    )
                  }
                  value={fileListWidth}
                  min={FILE_LIST_MIN_WIDTH}
                  max={fileListMaxWidth}
                />
              </>
            )}
            <ConsoleCard className="flex min-w-0 flex-1 flex-col">
              <ConsoleCardHeader className="flex shrink-0 items-center justify-between gap-2">
                <FilePath path={selected.path} className="text-xs text-foreground" />
                <SegmentedControl
                  value={effectiveLayout}
                  options={["unified", "split"]}
                  onChange={setLayout}
                  disabledOptions={isTooNarrowForSplit ? ["split"] : undefined}
                  disabledReason="Panel too narrow for split view"
                />
              </ConsoleCardHeader>
              <SharedFileNotices shared={sharedByPath.get(selected.path) ?? NOT_SHARED} onIgnored={() => fileItemsRef.current?.focus()} />
              {selected.hunks.length === 0 ? (
                <div className="flex-1 overflow-y-auto">
                  <p className="px-4 py-3 font-mono text-xs text-subtle-foreground">No hunks (rename, binary or mode change only, or unstaged changes that undo the staged ones), so this file can't be marked as reviewed.</p>
                </div>
              ) : (
                <DiffHunkList
                  hunks={selected.hunks}
                  layout={effectiveLayout}
                  path={selected.path}
                  note={selected.truncatedFrom != null ? `${TRUNCATED_NOTE} It can't be marked as reviewed.${isBranch ? "" : " Staging takes the whole file."}` : undefined}
                  comments={placedComments.filter(({ comment, drift }) => !drift && comment.path === selected.path)}
                  onCommentRequest={requestComment}
                />
              )}
            </ConsoleCard>
          </div>
          {isNarrowDiff && (
            <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-subtle-foreground">
              <span data-testid="diff-reviewed-count">{reviewedText}</span>
              <span>{isBranch ? (notCommitted(selected) ? "Not committed" : "Committed") : STAGE_STATE_LABEL[stageStateOf(selected)]}</span>
              {onToggleStage && !isBranch && (
                <button
                  type="button"
                  onClick={() => onToggleStage(selected)}
                  className="rounded-sm border border-border px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
                >
                  {STAGE_ACTION_LABEL[stageActionOf(selected, scope)]}
                </button>
              )}
              {isReviewable(selected) && (
                <button
                  type="button"
                  onClick={() => toggleReviewed(selected)}
                  aria-pressed={reviewed.has(selected.path)}
                  className="rounded-sm border border-border px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
                >
                  {reviewed.has(selected.path) ? "Reviewed" : "Mark reviewed"}
                </button>
              )}
              {onOpenFile && (
                <button
                  type="button"
                  onClick={() => onOpenFile(selected.path)}
                  className="rounded-sm border border-border px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-ring"
                >
                  Open file
                </button>
              )}
              {onDiscard && selected.status !== "R" && (
                <button
                  type="button"
                  onClick={() => void handleDiscard(selected)}
                  className="rounded-sm border border-border px-1.5 py-0.5 text-destructive transition-colors hover:bg-surface-2 focus-ring"
                >
                  Discard
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {notesOpen && list.length > 0 && (
        <div className="flex shrink-0 flex-col gap-1 border-t border-border pt-2">
          <label htmlFor="diff-review-notes" className="font-mono text-micro uppercase tracking-[0.14em] text-subtle-foreground">
            Review notes
          </label>
          <textarea
            id="diff-review-notes"
            aria-label="Review notes"
            value={notes}
            // Typing over notes that are not read yet would replace them.
            disabled={!reviewsLoaded}
            onChange={(e) => updateReview(workspaceId, rootKey, () => ({ notes: e.target.value }))}
            rows={2}
            placeholder="Add context for the agent — what to fix, what to keep."
            className="w-full resize-none rounded-md border border-border bg-background px-2 py-1.5 font-mono text-xs text-foreground outline-none placeholder:text-subtle-foreground focus-ring disabled:opacity-50"
          />
        </div>
      )}
      {(isBranch ? files !== null : onCommit && (list.length > 0 || hasStagedChanges || (files !== null && unpushed !== 0))) && (
        <div className="sticky bottom-0 z-10 shrink-0 bg-card/95 backdrop-blur">
          <CommitBox
            key={reviewKey}
            draftKey={reviewKey}
            disabled={!hasStagedChanges}
            partlyStaged={partlyStaged}
            onCommit={onCommit}
            hint="To stage or commit, switch to All."
            unpushed={unpushed}
            branch={branch}
            committedSummary={committedSummary}
            onPush={onPush}
          />
        </div>
      )}
      {confirmDialogJsx}
    </div>
  );
}
