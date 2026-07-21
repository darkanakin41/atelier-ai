import { cn } from "@/lib/utils";
import type { DiffHunk, DiffLine } from "@/lib/gitDiff";

type Props = { hunk: DiffHunk; layout: "unified" | "split" };

const LINE_BG: Record<DiffLine["origin"], string> = {
  "+": "bg-emerald-500/10",
  "-": "bg-destructive/10",
  " ": "",
};

const LINE_ACCENT: Record<DiffLine["origin"], string> = {
  "+": "var(--pulse)",
  "-": "var(--destructive)",
  " ": "transparent",
};

// Pairs removed/added lines positionally within the hunk so a split view can
// show them side by side, padding the shorter side with a blank cell — this
// is a layout concern only, the underlying DiffLine[] never changes.
function splitRows(lines: DiffLine[]): { left: DiffLine | null; right: DiffLine | null }[] {
  const rows: { left: DiffLine | null; right: DiffLine | null }[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.origin === " ") {
      rows.push({ left: line, right: line });
      i += 1;
      continue;
    }
    const removed: DiffLine[] = [];
    while (i < lines.length && lines[i].origin === "-") {
      removed.push(lines[i]);
      i += 1;
    }
    const added: DiffLine[] = [];
    while (i < lines.length && lines[i].origin === "+") {
      added.push(lines[i]);
      i += 1;
    }
    const max = Math.max(removed.length, added.length);
    for (let j = 0; j < max; j += 1) {
      rows.push({ left: removed[j] ?? null, right: added[j] ?? null });
    }
  }
  return rows;
}

export function DiffHunkView({ hunk, layout }: Props) {
  return (
    <div className="flex flex-col">
      <div className="bg-muted/30 px-3 py-1.5 font-mono text-[9px] text-muted-foreground/60">{hunk.header}</div>
      {layout === "unified" ? (
        <div>
          {hunk.lines.map((line, i) => (
            <div
              key={i}
              data-testid="diff-line-unified"
              className={cn("flex gap-2 border-l-2 px-2.5 py-px font-mono text-[10px]", LINE_BG[line.origin])}
              style={{ borderLeftColor: LINE_ACCENT[line.origin] }}
            >
              <span className="w-4 shrink-0 select-none text-muted-foreground/40">{line.origin}</span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap">{line.content}</span>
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
                  "w-1/2 border-l-2 px-2.5 py-px font-mono text-[10px] whitespace-pre-wrap",
                  row.left && LINE_BG[row.left.origin],
                )}
                style={{ borderLeftColor: row.left ? LINE_ACCENT[row.left.origin] : "transparent" }}
              >
                {row.left?.content ?? ""}
              </div>
              <div
                data-testid="diff-split-right"
                className={cn(
                  "w-1/2 border-l-2 px-2.5 py-px font-mono text-[10px] whitespace-pre-wrap",
                  row.right && LINE_BG[row.right.origin],
                )}
                style={{ borderLeftColor: row.right ? LINE_ACCENT[row.right.origin] : "transparent" }}
              >
                {row.right?.content ?? ""}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
