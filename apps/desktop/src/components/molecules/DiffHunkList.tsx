import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { CheckSquare, MessageSquarePlus, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DiffHunk, DiffLine } from "@/lib/gitDiff";
import { getHljs, type Hljs } from "@/lib/highlight";
import { detectLanguage } from "@/lib/highlightLanguage";
import { changedRanges, pairChangedLines } from "@/lib/diffLineDiff";
import { buildLineHtml } from "@/lib/diffLineHtml";
import { buildDiffRows, type DiffRow } from "@/lib/diffRows";
import { LineNumberGutter } from "@/components/atoms/LineNumberGutter";
import { IconButton } from "@/components/atoms/IconButton";

type Props = {
  hunks: DiffHunk[];
  layout: "unified" | "split";
  /** Names the code and makes it a tab stop, for a view with nothing else to focus in it. */
  label?: string;
  path?: string;
  /** Shown above the lines, e.g. when they are not the whole file. */
  note?: string;
  comments?: { line: number }[];
  onCommentRequest?: (line: number) => void;
  selectedHunks?: Set<number>;
  onToggleHunk?: (index: number) => void;
};

const LINE_BG: Record<DiffLine["origin"], string> = {
  "+": "bg-pulse/10",
  "-": "bg-destructive/10",
  " ": "",
};

const LINE_ACCENT: Record<DiffLine["origin"], string> = {
  "+": "var(--pulse)",
  "-": "var(--destructive)",
  " ": "transparent",
};

const MARK_CLASS: Record<"+" | "-", string> = {
  "+": "rounded-[1px] bg-pulse/30 text-inherit",
  "-": "rounded-[1px] bg-destructive/30 text-inherit",
};

const EMPTY_HTML = { __html: "" };

// Only initial-paint guesses — actual heights are measured per row via
// measureElement, since diff lines wrap (unlike CodeViewer's non-wrapping
// whitespace-pre rows, where a fixed height is exact).
const LINE_ROW_HEIGHT = 14;
const HUNK_HEADER_ROW_HEIGHT = 24;

export function DiffHunkList({ hunks, layout, label, path, note, comments, onCommentRequest, selectedHunks, onToggleHunk }: Props) {
  const [hljs, setHljs] = useState<Hljs | null>(null);
  const language = useMemo(() => (path ? detectLanguage(path) : undefined), [path]);
  const parentRef = useRef<HTMLDivElement>(null);

  const commentCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const comment of comments ?? []) counts.set(comment.line, (counts.get(comment.line) ?? 0) + 1);
    return counts;
  }, [comments]);

  useEffect(() => {
    if (!language) return;
    let cancelled = false;
    getHljs()
      .then((h) => { if (!cancelled) setHljs(h); })
      .catch(() => { console.warn("DiffHunkList: failed to load syntax highlighter"); });
    return () => { cancelled = true; };
  }, [language]);

  // Compares and highlights a line the first time it is on screen, then keeps
  // the result for as long as the diff stays the same. It keeps the object too:
  // React writes the HTML to the page again for a new one, equal or not.
  const lineHtml = useMemo(() => {
    const pairs = new Map(hunks.flatMap((hunk) => [...pairChangedLines(hunk.lines)]));
    const htmlByLine = new Map<DiffLine, { __html: string }>();
    return (line: DiffLine) => {
      const known = htmlByLine.get(line);
      if (known) return known;
      const markClass = line.origin === "-" ? MARK_CLASS["-"] : MARK_CLASS["+"];
      const html = { __html: buildLineHtml(hljs, language, line.content, changedRanges(line, pairs.get(line)), markClass) };
      htmlByLine.set(line, html);
      return html;
    };
  }, [hunks, hljs, language]);

  const rows = useMemo(() => buildDiffRows(hunks, layout), [hunks, layout]);

  // `buildDiffRows` flattens hunks without carrying their index; walk the rows
  // once so each hunk-header knows which hunk (in `hunks`) it belongs to.
  const rowHunkIndexes = useMemo(() => {
    let hunkIndex = -1;
    return rows.map((row) => (row.kind === "hunk-header" ? (hunkIndex += 1) : hunkIndex));
  }, [rows]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => (rows[i].kind === "hunk-header" ? HUNK_HEADER_ROW_HEIGHT : LINE_ROW_HEIGHT),
    overscan: 16,
  });

  function renderCommentControl(line: DiffLine) {
    if (!onCommentRequest || line.newLineno == null) return null;
    const lineNo = line.newLineno;
    const count = commentCounts.get(lineNo) ?? 0;
    return (
      <button
        type="button"
        onClick={() => onCommentRequest(lineNo)}
        aria-label={`Comment on line ${lineNo}`}
        className={cn(
          "flex shrink-0 items-center gap-0.5 rounded-sm px-1 font-mono text-micro transition-colors hover:bg-surface-2 hover:text-foreground focus-ring",
          count > 0 ? "text-pulse" : "text-subtle-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
        )}
      >
        <MessageSquarePlus className="size-3" aria-hidden="true" />
        {count > 0 && <span data-testid={`diff-comment-count-${lineNo}`}>{count}</span>}
      </button>
    );
  }

  function renderHunkToggle(hunkIndex: number) {
    if (!onToggleHunk) return null;
    const selected = selectedHunks?.has(hunkIndex) ?? false;
    const hunkNumber = hunkIndex + 1;
    return (
      <IconButton
        icon={selected ? CheckSquare : Square}
        label={`${selected ? "Exclude" : "Include"} hunk ${hunkNumber} in review`}
        pressed={selected}
        size="xs"
        className="-my-1"
        onClick={() => onToggleHunk(hunkIndex)}
      />
    );
  }

  function renderRow(row: DiffRow, hunkIndex: number) {
    if (row.kind === "hunk-header") {
      return (
        <div className="flex items-center gap-1.5 bg-muted/30 px-3 py-1.5 font-mono text-xs text-muted-foreground">
          {renderHunkToggle(hunkIndex)}
          <span>{row.header}</span>
        </div>
      );
    }
    if (row.kind === "unified-line") {
      const { line } = row;
      return (
        <div
          data-testid="diff-line-unified"
          className={cn("group flex gap-2 border-l-2 px-2.5 py-px font-mono text-xs", LINE_BG[line.origin])}
          style={{ borderLeftColor: LINE_ACCENT[line.origin] }}
        >
          <LineNumberGutter oldLineno={line.oldLineno} newLineno={line.newLineno} />
          <span data-testid="diff-origin-glyph" className="w-4 shrink-0 select-none text-subtle-foreground">
            {line.origin}
          </span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap" dangerouslySetInnerHTML={lineHtml(line)} />
          {renderCommentControl(line)}
        </div>
      );
    }
    const { left, right } = row;
    return (
      <div data-testid="diff-split-row" className="flex">
        {renderSplitCell(left, "diff-split-left", <LineNumberGutter oldLineno={left?.oldLineno} />)}
        {renderSplitCell(right, "diff-split-right", <LineNumberGutter newLineno={right?.newLineno} />, true)}
      </div>
    );
  }

  function renderSplitCell(line: DiffLine | null, testId: string, gutter: ReactNode, withCommentControl = false) {
    return (
      <div
        data-testid={testId}
        className={cn("group flex w-1/2 border-l-2 px-2.5 py-px font-mono text-xs", line && LINE_BG[line.origin])}
        style={{ borderLeftColor: line ? LINE_ACCENT[line.origin] : "transparent" }}
      >
        {line && gutter}
        <span data-testid="diff-origin-glyph" className="w-4 shrink-0 select-none text-subtle-foreground">
          {line?.origin}
        </span>
        <span
          className="min-w-0 flex-1 whitespace-pre-wrap"
          dangerouslySetInnerHTML={line ? lineHtml(line) : EMPTY_HTML}
        />
        {withCommentControl && line && renderCommentControl(line)}
      </div>
    );
  }

  return (
    <>
      {note && <p className="shrink-0 border-b border-border px-3 py-1.5 font-mono text-xs text-signal-amber">{note}</p>}
      <div
        ref={parentRef}
        {...(label && { role: "region", "aria-label": label, tabIndex: 0 })}
        className={cn("flex-1 overflow-y-auto", label && "focus-ring")}
      >
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((vItem) => (
            <div
              key={vItem.key}
              ref={virtualizer.measureElement}
              data-index={vItem.index}
              style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${vItem.start}px)` }}
            >
              {renderRow(rows[vItem.index], rowHunkIndexes[vItem.index])}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
