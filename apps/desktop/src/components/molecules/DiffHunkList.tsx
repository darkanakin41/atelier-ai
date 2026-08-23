import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@/lib/utils";
import type { DiffHunk, DiffLine } from "@/lib/gitDiff";
import { getHljs, type Hljs } from "@/lib/highlight";
import { detectLanguage } from "@/lib/highlightLanguage";
import { computeDiffRanges, type CharRange } from "@/lib/diffLineDiff";
import { buildLineHtml } from "@/lib/diffLineHtml";
import { buildDiffRows, type DiffRow } from "@/lib/diffRows";
import { LineNumberGutter } from "@/components/atoms/LineNumberGutter";

type Props = { hunks: DiffHunk[]; layout: "unified" | "split"; path?: string };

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

// Only initial-paint guesses — actual heights are measured per row via
// measureElement, since diff lines wrap (unlike CodeViewer's non-wrapping
// whitespace-pre rows, where a fixed height is exact).
const LINE_ROW_HEIGHT = 14;
const HUNK_HEADER_ROW_HEIGHT = 24;

export function DiffHunkList({ hunks, layout, path }: Props) {
  const [hljs, setHljs] = useState<Hljs | null>(null);
  const language = useMemo(() => (path ? detectLanguage(path) : undefined), [path]);
  const parentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!language) return;
    let cancelled = false;
    getHljs()
      .then((h) => { if (!cancelled) setHljs(h); })
      .catch(() => { console.warn("DiffHunkList: failed to load syntax highlighter"); });
    return () => { cancelled = true; };
  }, [language]);

  const lineRanges = useMemo(() => {
    const ranges = new Map<DiffLine, CharRange[]>();
    for (const hunk of hunks) {
      for (const [line, range] of computeDiffRanges(hunk.lines)) ranges.set(line, range);
    }
    return ranges;
  }, [hunks]);

  const rows = useMemo(() => buildDiffRows(hunks, layout), [hunks, layout]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => (rows[i].kind === "hunk-header" ? HUNK_HEADER_ROW_HEIGHT : LINE_ROW_HEIGHT),
    overscan: 16,
  });

  function lineHtml(line: DiffLine): string {
    const ranges: CharRange[] = lineRanges.get(line) ?? [];
    const markClass = line.origin === "-" ? MARK_CLASS["-"] : MARK_CLASS["+"];
    return buildLineHtml(hljs, language, line.content, ranges, markClass);
  }

  function renderRow(row: DiffRow) {
    if (row.kind === "hunk-header") {
      return <div className="bg-muted/30 px-3 py-1.5 font-mono text-micro text-muted-foreground">{row.header}</div>;
    }
    if (row.kind === "unified-line") {
      const { line } = row;
      return (
        <div
          data-testid="diff-line-unified"
          className={cn("flex gap-2 border-l-2 px-2.5 py-px font-mono text-micro", LINE_BG[line.origin])}
          style={{ borderLeftColor: LINE_ACCENT[line.origin] }}
        >
          <LineNumberGutter oldLineno={line.oldLineno} newLineno={line.newLineno} />
          <span className="w-4 shrink-0 select-none text-subtle-foreground">{line.origin}</span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap" dangerouslySetInnerHTML={{ __html: lineHtml(line) }} />
        </div>
      );
    }
    const { left, right } = row;
    return (
      <div data-testid="diff-split-row" className="flex">
        <div
          data-testid="diff-split-left"
          className={cn("flex w-1/2 border-l-2 px-2.5 py-px font-mono text-micro", left && LINE_BG[left.origin])}
          style={{ borderLeftColor: left ? LINE_ACCENT[left.origin] : "transparent" }}
        >
          {left && <LineNumberGutter oldLineno={left.oldLineno} />}
          <span
            className="min-w-0 flex-1 whitespace-pre-wrap"
            dangerouslySetInnerHTML={{ __html: left ? lineHtml(left) : "" }}
          />
        </div>
        <div
          data-testid="diff-split-right"
          className={cn("flex w-1/2 border-l-2 px-2.5 py-px font-mono text-micro", right && LINE_BG[right.origin])}
          style={{ borderLeftColor: right ? LINE_ACCENT[right.origin] : "transparent" }}
        >
          {right && <LineNumberGutter newLineno={right.newLineno} />}
          <span
            className="min-w-0 flex-1 whitespace-pre-wrap"
            dangerouslySetInnerHTML={{ __html: right ? lineHtml(right) : "" }}
          />
        </div>
      </div>
    );
  }

  return (
    <div ref={parentRef} className="flex-1 overflow-y-auto">
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualizer.getVirtualItems().map((vItem) => (
          <div
            key={vItem.key}
            ref={virtualizer.measureElement}
            data-index={vItem.index}
            style={{ position: "absolute", top: 0, left: 0, right: 0, transform: `translateY(${vItem.start}px)` }}
          >
            {renderRow(rows[vItem.index])}
          </div>
        ))}
      </div>
    </div>
  );
}
