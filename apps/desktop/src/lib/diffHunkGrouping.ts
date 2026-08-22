import type { DiffLine } from "@/lib/gitDiff";

// Walks a hunk's lines into context lines and removed/added runs — the one
// grouping rule that both the split-view layout and intra-line diff pairing
// are built on, so they can't drift apart.
export type HunkSegment =
  | { kind: "context"; line: DiffLine }
  | { kind: "change"; removed: DiffLine[]; added: DiffLine[] };

export function groupHunkLines(lines: DiffLine[]): HunkSegment[] {
  const segments: HunkSegment[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.origin === " ") {
      segments.push({ kind: "context", line });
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
    segments.push({ kind: "change", removed, added });
  }
  return segments;
}
