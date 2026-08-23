import type { DiffHunk, DiffLine } from "@/lib/gitDiff";
import { groupHunkLines } from "@/lib/diffHunkGrouping";

export type DiffRow =
  | { kind: "hunk-header"; header: string }
  | { kind: "unified-line"; line: DiffLine }
  | { kind: "split-row"; left: DiffLine | null; right: DiffLine | null };

// Pairs removed/added lines positionally within a hunk so a split view can
// show them side by side, padding the shorter side with a blank cell — this
// is a layout concern only, the underlying DiffLine[] never changes.
function splitHunkRows(lines: DiffLine[]): { left: DiffLine | null; right: DiffLine | null }[] {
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

// Flattens every hunk of a file into a single row list (hunk headers and
// lines all as entries) so the whole file can be rendered by one
// virtualizer instead of one per hunk.
export function buildDiffRows(hunks: DiffHunk[], layout: "unified" | "split"): DiffRow[] {
  const rows: DiffRow[] = [];
  for (const hunk of hunks) {
    rows.push({ kind: "hunk-header", header: hunk.header });
    if (layout === "unified") {
      for (const line of hunk.lines) rows.push({ kind: "unified-line", line });
    } else {
      for (const pair of splitHunkRows(hunk.lines)) rows.push({ kind: "split-row", ...pair });
    }
  }
  return rows;
}
