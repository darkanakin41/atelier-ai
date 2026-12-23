import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { useVirtualizer } from "@tanstack/react-virtual";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Check, Code2, Copy, Eye, History, Search, X } from "lucide-react";
import { escapeHtml, getHljs, type Hljs } from "@/lib/highlight";
import { renderMarkdown } from "@/lib/markdown";
import { parseError, isBinaryFileError } from "@/lib/error";
import { readFileContent, readFileContentBinary } from "@/lib/localFile";
import { startFileWatch, stopFileWatch } from "@/lib/fileWatch";
import { getFileExtension } from "@/lib/fileExtension";
import { imageMimeType } from "@/lib/imagePreview";
import { detectLanguage } from "@/lib/highlightLanguage";
import type { Match } from "@/lib/codeSearch";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { FocusableTooltipTarget } from "@/components/atoms/FocusableTooltipTarget";
import { useCodeSearchMatches } from "@/lib/useCodeSearchMatches";
import { useGitBlame } from "@/lib/useGitBlame";
import { injectMarks } from "@/lib/diffLineHtml";
import { readGitCommitDiff } from "@/lib/gitCommits";
import type { FileDiff } from "@/lib/gitDiff";
import { MarkdownHtml } from "@/components/molecules/MarkdownHtml";
import { CodeSearchBar } from "@/components/molecules/CodeSearchBar";
import { BlameGutterCell } from "@/components/molecules/BlameGutterCell";
import { CommitDiffView } from "@/components/organisms/CommitDiffView";
import { IconButton } from "@/components/atoms/IconButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { registerPaneFocus } from "@/lib/paneFocusRegistry";

function highlightCode(hljs: Hljs, content: string, filename: string): string {
  const lang = detectLanguage(filename);
  try {
    // No highlightAuto fallback: it runs every registered language over the
    // whole file on the main thread, which freezes the app on a large log.
    return lang ? hljs.highlight(content, { language: lang }).value : escapeHtml(content);
  } catch {
    return escapeHtml(content);
  }
}

function isMarkdown(filename: string): boolean {
  const ext = getFileExtension(filename);
  return ext === "md" || ext === "mdx";
}

const MD_VIEW_MODES = [
  { mode: "rendered" as const, icon: Eye, label: "Rendered view", title: "Rendered" },
  { mode: "raw" as const, icon: Code2, label: "Raw view", title: "Raw" },
];

const SCROLL_PANE_CLASS = "flex-1 overflow-auto focus-ring";

type Props = {
  sessionId?: string;
  filename: string;
  path: string;
  folder?: string;
  remoteHost?: string;
  hideHeader?: boolean;
  onClose: () => void;
  onWikilinkClick?: (path: string) => void;
};

export function CodeViewer({ sessionId, filename, path, folder, remoteHost, hideHeader, onClose, onWikilinkClick }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<string[] | null>(null);
  const [mdHtml, setMdHtml] = useState<string | null>(null);
  const [mdViewMode, setMdViewMode] = useState<"rendered" | "raw">("rendered");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBinary, setIsBinary] = useState(false);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchIndex, setMatchIndex] = useState(0);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [blameOn, setBlameOn] = useState(false);
  const [blameCommit, setBlameCommit] = useState<string | null>(null);
  const [blameCommitFiles, setBlameCommitFiles] = useState<FileDiff[] | null>(null);
  const [blameCommitError, setBlameCommitError] = useState<unknown>(null);
  const parentRef = useRef<HTMLDivElement>(null);
  const mdScrollRef = useRef<HTMLDivElement>(null);
  // Tracks which commit's diff is currently wanted, so clicking blame cell A
  // then B before A's fetch resolves can't have A's response overwrite B's
  // diff — same out-of-order guard as GitCommitList's diffRequestRef.
  const blameCommitRequestRef = useRef<string | null>(null);

  const blameState = useGitBlame(blameOn, folder, path, remoteHost);

  function openBlameCommit(commitHash: string) {
    if (!folder) return;
    setBlameCommit(commitHash);
    setBlameCommitFiles(null);
    setBlameCommitError(null);
    blameCommitRequestRef.current = commitHash;
    readGitCommitDiff(folder, commitHash, remoteHost)
      .then((files) => {
        if (blameCommitRequestRef.current === commitHash) setBlameCommitFiles(files);
      })
      .catch((e) => {
        if (blameCommitRequestRef.current === commitHash) setBlameCommitError(e);
      });
  }

  const lines = highlighted ?? [];
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 20,
    overscan: 16,
  });

  const contentLines = useMemo(() => content?.split("\n") ?? [], [content]);
  // Debounced so a slow (or pathological) query doesn't dispatch a new
  // search worker request on every keystroke — only once typing settles.
  // The search bar itself still reflects `searchQuery` live.
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 200);
  // Runs off the main thread with a hard deadline, since a pathological
  // regex (e.g. `(a+)+$`) has catastrophic-backtracking worst-case time no
  // input-length cap can bound (#412) — see useCodeSearchMatches.
  const { matches, matchedQuery, status: searchStatus } = useCodeSearchMatches(content ?? "", debouncedSearchQuery, {
    caseSensitive,
    regex: useRegex,
  });
  // Compares against the live (undebounced) query, not just the debounced
  // one: `matchedQuery` also covers the dispatch-to-response window the
  // debounce comparison alone would miss. A separate `pending` boolean set
  // from the hook's own effect was tried and found insufficient — it lags
  // one commit behind the render where the debounce settles (passive
  // effects flush after that render), so for exactly one commit `matches`
  // was stale while the boolean already said "not pending", scrolling the
  // viewport to the previous query's match before jumping to the right one.
  const searchOutOfDate = matchedQuery !== searchQuery;
  // A "timed out"/"failed" status describes the resolved (debounced) query,
  // not necessarily the one the user is currently looking at — same
  // staleness gap as `matches` above. Fall back to "ok" while out of date
  // rather than showing a stale verdict for a query that hasn't been
  // searched yet.
  const displayedSearchStatus = searchOutOfDate ? "ok" : searchStatus;
  const matchesByLine = useMemo(() => {
    const map = new Map<number, Match[]>();
    for (const m of matches) {
      const arr = map.get(m.line) ?? [];
      arr.push(m);
      map.set(m.line, arr);
    }
    return map;
  }, [matches]);
  const matchSet = useMemo(() => new Set(matches.map((m) => m.line)), [matches]);
  const currentMatchObj = matches.length > 0 ? matches[Math.min(matchIndex, matches.length - 1)] : undefined;
  const currentLine = currentMatchObj?.line;
  const showRendered = mdHtml !== null && mdViewMode === "rendered";
  // Read fresh inside the focus handler below, which is registered once on
  // mount — a plain closure over `showRendered` would keep focusing whichever
  // pane was visible at registration time.
  const showRenderedRef = useRef(showRendered);
  useEffect(() => {
    showRenderedRef.current = showRendered;
  }, [showRendered]);

  useEffect(() => {
    if (!sessionId) return;
    return registerPaneFocus(sessionId, () => {
      (showRenderedRef.current ? mdScrollRef : parentRef).current?.focus();
    });
  }, [sessionId]);

  useEffect(() => {
    if (showRendered || currentLine === undefined || searchOutOfDate) return;
    virtualizer.scrollToIndex(currentLine, { align: "center" });
  }, [currentLine, showRendered, virtualizer, searchOutOfDate]);

  useEffect(() => {
    if (!showRendered || currentLine === undefined || searchOutOfDate) return;
    const el = mdScrollRef.current;
    if (!el) return;
    // The rendered HTML has no per-line DOM mapping back to the source, so an
    // exact scroll-to-match isn't possible here — approximate it by scrolling
    // proportionally to the match's position among the raw source lines.
    const ratio = contentLines.length > 1 ? currentLine / (contentLines.length - 1) : 0;
    el.scrollTop = ratio * Math.max(el.scrollHeight - el.clientHeight, 0);
  }, [currentLine, showRendered, contentLines.length, searchOutOfDate]);

  // `silent` (a background reload triggered by the file watcher below) skips
  // the `loading`/error-state reset so an external edit doesn't blank the
  // pane or lose the reader's scroll position while the fresh content loads.
  const loadContent = useCallback((isCancelled: () => boolean, silent: boolean) => {
    // Images route straight to the binary read: the text-read path's own size cap is far
    // smaller than the image size cap, so a `parse_error`-only check here would never fire
    // for a mid-size image that fails the text read as merely "too large" rather than binary.
    const mime = imageMimeType(filename);
    if (mime) {
      readFileContentBinary(path, remoteHost)
        .then((base64) => {
          if (isCancelled()) return;
          setImageDataUrl(`data:${mime};base64,${base64}`);
          setError(null);
          if (!silent) setLoading(false);
        })
        .catch((e) => {
          if (isCancelled()) return;
          setError(parseError(e));
          if (!silent) setLoading(false);
        });
      return;
    }

    readFileContent(path, remoteHost)
      .then(async (c) => {
        if (isCancelled()) return;
        const hljs = await getHljs();
        if (isCancelled()) return;
        setContent(c);
        setHighlighted(highlightCode(hljs, c, filename).split("\n"));
        if (isMarkdown(filename)) setMdHtml(renderMarkdown(c));
        // A silent reload can be the one that recovers from a transient read failure.
        setError(null);
        setIsBinary(false);
        if (!silent) setLoading(false);
      })
      .catch((e) => {
        if (isCancelled()) return;
        if (isBinaryFileError(e)) {
          setIsBinary(true);
        } else {
          setError(parseError(e));
        }
        if (!silent) setLoading(false);
      });
  }, [filename, path, remoteHost]);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setHighlighted(null);
    setMdHtml(null);
    setMdViewMode("rendered");
    setLoading(true);
    setError(null);
    setIsBinary(false);
    setImageDataUrl(null);
    setSearchOpen(false);
    setSearchQuery("");
    setMatchIndex(0);
    setBlameOn(false);
    setBlameCommit(null);
    setBlameCommitFiles(null);
    blameCommitRequestRef.current = null;

    loadContent(() => cancelled, false);

    return () => { cancelled = true; };
  }, [path, remoteHost, filename, loadContent]);

  // Re-reads the file whenever it changes on disk instead of requiring a
  // close/reopen — local only, matching start_git_watch's own filesystem-watch
  // limitation (SSH can't push change events for a remote workspace). Keyed
  // on sessionId *and* path (not sessionId alone): a pane's sessionId is
  // stable across files (openFile reuses the same pane/session for a newly
  // selected file), so an id of just the sessionId would let a stale event
  // from the just-stopped old-file watcher match the new file's watch.
  const watchId = `${sessionId ?? "file"}:${path}`;
  useEffect(() => {
    if (remoteHost) return;
    let disposed = false;
    let watchStarted = false;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;

    const unlistenPromise = listen<{ id: string }>("file-changed", (event) => {
      if (event.payload.id !== watchId) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => loadContent(() => cancelled, true), 300);
    });

    // Yield one microtask before starting the watch, so React StrictMode's
    // synchronous effect cleanup (mount → cleanup → mount) lands first —
    // same pattern as usePtySession.ts. Without it, a same-id remount's
    // start/stop calls (independent, fire-and-forget IPC with no ordering
    // guarantee) can interleave as start→start→stop instead of start→stop→
    // start, since `stop_file_watch` only knows the watch id, not which
    // start it's meant to undo — that leaves the live mount's watcher
    // torn down and the pane never notified again. After the yield,
    // `disposed` means this was the phantom mount: skip starting a watch
    // (and, in cleanup, skip stopping one) that was never registered.
    (async () => {
      await Promise.resolve();
      if (disposed) return;
      watchStarted = true;
      startFileWatch(watchId, path).catch((e) => {
        console.warn(`Couldn't watch ${path} for changes:`, e);
      });
    })();

    return () => {
      disposed = true;
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      if (watchStarted) stopFileWatch(watchId).catch(() => {});
      unlistenPromise.then((fn) => fn());
    };
  }, [watchId, path, remoteHost, loadContent]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  function handleCopy() {
    if (content === null) return;
    writeText(content)
      .then(() => setCopied(true))
      .catch(() => {});
  }

  const canSearch = highlighted !== null;

  // Marks the current occurrence (if any) more strongly than the line's other
  // occurrences, in two passes — inserting <mark> tags never changes the
  // plain-text length, so the second pass's character offsets stay valid.
  function markLine(index: number, html: string): string {
    const lineMatches = matchesByLine.get(index);
    if (!lineMatches) return html;
    const other = lineMatches.filter((m) => m !== currentMatchObj).map((m): [number, number] => [m.start, m.end]);
    const current = lineMatches.filter((m) => m === currentMatchObj).map((m): [number, number] => [m.start, m.end]);
    const withOther = injectMarks(html, other, "rounded-sm bg-[var(--primary)]/30 text-inherit");
    return injectMarks(withOther, current, "rounded-sm bg-[var(--primary)]/60 text-inherit");
  }

  function nextMatch() {
    if (matches.length === 0) return;
    setMatchIndex((i) => (i + 1) % matches.length);
  }

  function prevMatch() {
    if (matches.length === 0) return;
    setMatchIndex((i) => (i - 1 + matches.length) % matches.length);
  }

  function closeSearch() {
    setSearchOpen(false);
    setSearchQuery("");
    setMatchIndex(0);
    // The closed search bar's input/close button is unmounted, so the browser
    // would otherwise drop focus to <body> — return it to whichever pane is
    // mounted so Ctrl+F can reopen search immediately without an extra click.
    (showRendered ? mdScrollRef : parentRef).current?.focus();
  }

  function openSearch() {
    // Rendered markdown has no per-line DOM mapping, so matches can't be
    // highlighted or scrolled to precisely there — force raw view, where
    // search behaves exactly like it does for code files.
    if (mdHtml !== null) setMdViewMode("raw");
    setSearchOpen(true);
  }

  function handleRootKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (canSearch && e.ctrlKey && e.key === "f") {
      e.preventDefault();
      openSearch();
    }
  }

  return (
    // Not itself interactive — just a Ctrl+F shortcut listener bubbled up from
    // whatever real control (scroll pane, search input) currently has focus.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="flex h-full w-full flex-col overflow-hidden" onKeyDown={handleRootKeyDown}>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-2 py-1.5">
        {!hideHeader && (
          <Tooltip>
            <TooltipTrigger asChild>
              <FocusableTooltipTarget className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
                {filename}
              </FocusableTooltipTarget>
            </TooltipTrigger>
            <TooltipContent>{path}</TooltipContent>
          </Tooltip>
        )}
        {hideHeader && <div className="min-w-0 flex-1" />}
        {mdHtml !== null &&
          MD_VIEW_MODES.map(({ mode, icon, label, title }) => (
            <Tooltip key={mode}>
              <TooltipTrigger asChild>
                <IconButton
                  icon={icon}
                  onClick={() => setMdViewMode(mode)}
                  label={label}
                  pressed={mdViewMode === mode}
                />
              </TooltipTrigger>
              <TooltipContent>{title}</TooltipContent>
            </Tooltip>
          ))}
        {canSearch && (
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton icon={Search} onClick={openSearch} label="Search in file" />
            </TooltipTrigger>
            <TooltipContent>Search in file</TooltipContent>
          </Tooltip>
        )}
        {canSearch && folder && (
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton
                icon={History}
                onClick={() => setBlameOn((v) => !v)}
                label="Toggle blame gutter"
                pressed={blameOn}
              />
            </TooltipTrigger>
            <TooltipContent>Blame</TooltipContent>
          </Tooltip>
        )}
        {!loading && !error && !isBinary && content !== null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <IconButton icon={copied ? Check : Copy} onClick={handleCopy} label="Copy" />
            </TooltipTrigger>
            <TooltipContent>Copy</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <IconButton icon={X} onClick={onClose} label="Close" />
          </TooltipTrigger>
          <TooltipContent>Close</TooltipContent>
        </Tooltip>
      </div>

      {searchOpen && canSearch && (
        <CodeSearchBar
          query={searchQuery}
          onQueryChange={(q) => { setSearchQuery(q); setMatchIndex(0); }}
          matchCount={matches.length}
          currentIndex={Math.min(matchIndex, Math.max(matches.length - 1, 0))}
          status={displayedSearchStatus}
          onNext={nextMatch}
          onPrev={prevMatch}
          onClose={closeSearch}
          caseSensitive={caseSensitive}
          onCaseSensitiveChange={(v) => { setCaseSensitive(v); setMatchIndex(0); }}
          regex={useRegex}
          onRegexChange={(v) => { setUseRegex(v); setMatchIndex(0); }}
        />
      )}

      {blameOn && blameState.status === "error" && (
        <p className="px-3 py-1 font-mono text-xs text-destructive" title={blameState.message}>
          Blame unavailable: {blameState.message}
        </p>
      )}

      {loading ? (
        <div className="flex justify-center px-4 py-3">
          <svg className="size-3 animate-spin text-subtle-foreground" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
        </div>
      ) : blameCommit ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
          <CommitDiffView
            files={blameCommitFiles}
            error={blameCommitError}
            onRetry={() => openBlameCommit(blameCommit)}
            onBack={() => {
              blameCommitRequestRef.current = null;
              setBlameCommit(null);
              setBlameCommitFiles(null);
            }}
          />
        </div>
      ) : imageDataUrl ? (
        <div className={`${SCROLL_PANE_CLASS} flex items-center justify-center p-4`}>
          <img src={imageDataUrl} alt={filename} className="max-h-full max-w-full object-contain" />
        </div>
      ) : isBinary ? (
        <p className="px-3 py-2 font-mono text-xs text-muted-foreground">
          Binary file — preview not available
        </p>
      ) : error ? (
        <p className="px-3 py-2 font-mono text-xs text-destructive" title={error}>
          {error}
        </p>
      ) : showRendered ? (
        // Scrollable region made keyboard-operable (arrow/Page keys scroll it
        // once focused) per WCAG 2.1.1 — it has no other action of its own.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div ref={mdScrollRef} className={SCROLL_PANE_CLASS} tabIndex={0}>
          <MarkdownHtml className="md-preview px-4 py-3 text-sm" html={mdHtml} onWikilinkClick={onWikilinkClick} />
        </div>
      ) : (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div ref={parentRef} className={SCROLL_PANE_CLASS} tabIndex={0}>
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {virtualizer.getVirtualItems().map((vItem) => (
              <div
                key={vItem.key}
                className={`flex hover:bg-muted/20 ${
                  vItem.index === currentLine
                    ? "bg-[var(--primary)]/25"
                    : matchSet.has(vItem.index)
                      ? "bg-[var(--primary)]/10"
                      : ""
                }`}
                // min-width fills short lines to the pane's width for the hover
                // highlight; width: max-content lets long lines grow past it so
                // the scroll container picks up horizontal scroll, same as the
                // table this replaced.
                style={{
                  position: "absolute",
                  top: vItem.start,
                  minWidth: "100%",
                  width: "max-content",
                  height: vItem.size,
                }}
              >
                {blameOn && (
                  <BlameGutterCell
                    blame={blameState.status === "ready" ? blameState.byLine.get(vItem.index + 1) : undefined}
                    loading={blameState.status === "loading"}
                    onSelectCommit={openBlameCommit}
                  />
                )}
                <span className="w-8 shrink-0 select-none pl-2 pr-3 text-right font-mono text-xs leading-5 text-subtle-foreground">
                  {vItem.index + 1}
                </span>
                <span
                  className="pr-4 font-mono text-xs leading-5 whitespace-pre"
                  dangerouslySetInnerHTML={{ __html: markLine(vItem.index, lines[vItem.index] || " ") }}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
