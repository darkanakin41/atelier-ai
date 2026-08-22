import { useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { DiffHunk, DiffLine } from "@/lib/gitDiff";
import { getHljs, type Hljs } from "@/lib/highlight";
import { detectLanguage } from "@/lib/highlightLanguage";
import { computeDiffRanges, type CharRange } from "@/lib/diffLineDiff";
import { buildLineHtml } from "@/lib/diffLineHtml";
import { groupHunkLines } from "@/lib/diffHunkGrouping";
import { LineNumberGutter } from "@/components/atoms/LineNumberGutter";

type Props = { hunk: DiffHunk; layout: "unified" | "split"; path?: string };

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

// Pairs removed/added lines positionally within the hunk so a split view can
// show them side by side, padding the shorter side with a blank cell — this
// is a layout concern only, the underlying DiffLine[] never changes.
function splitRows(lines: DiffLine[]): { left: DiffLine | null; right: DiffLine | null }[] {
  const rows: { left: DiffLine | null; right: DiffLine | null }[] = [];
  for (const segment of groupHunkLines(lines)) {
    if (segment.kind === "context") {
      rows.push({ left: segment.line, right: segment.line });
      continue;
    }
    const max = Math.max(segment.removed.length, segment.added.length);
    for (let j = 0; j < max; j += 1) {
      rows.push({ left: segment.removed[j] ?? null, right: segment.added[j] ?? null });
    }
  }
  return rows;
}

export function DiffHunkView({ hunk, layout, path }: Props) {
  const [hljs, setHljs] = useState<Hljs | null>(null);
  const language = useMemo(() => (path ? detectLanguage(path) : undefined), [path]);

  useEffect(() => {
    if (!language) return;
    let cancelled = false;
    getHljs()
      .then((h) => { if (!cancelled) setHljs(h); })
      .catch(() => { console.warn("DiffHunkView: failed to load syntax highlighter"); });
    return () => { cancelled = true; };
  }, [language]);

  const lineRanges = useMemo(() => computeDiffRanges(hunk.lines), [hunk.lines]);

  function lineHtml(line: DiffLine): string {
    const ranges: CharRange[] = lineRanges.get(line) ?? [];
    const markClass = line.origin === "-" ? MARK_CLASS["-"] : MARK_CLASS["+"];
    return buildLineHtml(hljs, language, line.content, ranges, markClass);
  }

  return (
    <div className="flex flex-col">
      <div className="bg-muted/30 px-3 py-1.5 font-mono text-micro text-muted-foreground">{hunk.header}</div>
      {layout === "unified" ? (
        <div>
          {hunk.lines.map((line, i) => (
            <div
              key={i}
              data-testid="diff-line-unified"
              className={cn("flex gap-2 border-l-2 px-2.5 py-px font-mono text-micro", LINE_BG[line.origin])}
              style={{ borderLeftColor: LINE_ACCENT[line.origin] }}
            >
              <LineNumberGutter oldLineno={line.oldLineno} newLineno={line.newLineno} />
              <span className="w-4 shrink-0 select-none text-subtle-foreground">{line.origin}</span>
              <span
                className="min-w-0 flex-1 whitespace-pre-wrap"
                dangerouslySetInnerHTML={{ __html: lineHtml(line) }}
              />
            </div>
          ))}
        </div>
      ) : (
        <div>
          {splitRows(hunk.lines).map((row, i) => (
            <div key={i} data-testid="diff-split-row" className="flex">
              <div
                data-testid="diff-split-left"
                className={cn(
                  "flex w-1/2 border-l-2 px-2.5 py-px font-mono text-micro",
                  row.left && LINE_BG[row.left.origin],
                )}
                style={{ borderLeftColor: row.left ? LINE_ACCENT[row.left.origin] : "transparent" }}
              >
                {row.left && <LineNumberGutter oldLineno={row.left.oldLineno} />}
                <span
                  className="min-w-0 flex-1 whitespace-pre-wrap"
                  dangerouslySetInnerHTML={{ __html: row.left ? lineHtml(row.left) : "" }}
                />
              </div>
              <div
                data-testid="diff-split-right"
                className={cn(
                  "flex w-1/2 border-l-2 px-2.5 py-px font-mono text-micro",
                  row.right && LINE_BG[row.right.origin],
                )}
                style={{ borderLeftColor: row.right ? LINE_ACCENT[row.right.origin] : "transparent" }}
              >
                {row.right && <LineNumberGutter newLineno={row.right.newLineno} />}
                <span
                  className="min-w-0 flex-1 whitespace-pre-wrap"
                  dangerouslySetInnerHTML={{ __html: row.right ? lineHtml(row.right) : "" }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
