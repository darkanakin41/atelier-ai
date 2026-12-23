// Character-level diff between a removed line and its paired added line, so
// the UI can mark only the differing ranges instead of the whole line.

import { groupHunkLines } from "@/lib/diffHunkGrouping";
import type { DiffLine } from "@/lib/gitDiff";

export type CharRange = [number, number];

// Full O(n*m) LCS backtrack is only run on the post-trim middle section, so
// this cap bounds worst-case DP table size, not real-world line length.
const MAX_LCS_LENGTH = 200;

function lcsDiff(a: string, b: string): { aChanged: CharRange[]; bChanged: CharRange[] } {
  const n = a.length;
  const m = b.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const aChanged: CharRange[] = [];
  const bChanged: CharRange[] = [];
  let i = 0;
  let j = 0;
  let aStart = -1;
  let bStart = -1;

  while (i < n && j < m) {
    if (a[i] === b[j]) {
      if (aStart >= 0) { aChanged.push([aStart, i]); aStart = -1; }
      if (bStart >= 0) { bChanged.push([bStart, j]); bStart = -1; }
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      if (aStart < 0) aStart = i;
      i += 1;
    } else {
      if (bStart < 0) bStart = j;
      j += 1;
    }
  }
  if (aStart >= 0) aChanged.push([aStart, i]);
  if (bStart >= 0) bChanged.push([bStart, j]);
  if (i < n) aChanged.push([i, n]);
  if (j < m) bChanged.push([j, m]);
  return { aChanged, bChanged };
}

export function computeIntraLineDiff(
  oldText: string,
  newText: string,
): { oldRanges: CharRange[]; newRanges: CharRange[] } {
  if (oldText === newText) return { oldRanges: [], newRanges: [] };

  const minLen = Math.min(oldText.length, newText.length);
  let prefix = 0;
  while (prefix < minLen && oldText[prefix] === newText[prefix]) prefix += 1;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const oldMid = oldText.slice(prefix, oldText.length - suffix);
  const newMid = newText.slice(prefix, newText.length - suffix);
  if (oldMid.length === 0 && newMid.length === 0) return { oldRanges: [], newRanges: [] };

  if (oldMid.length > MAX_LCS_LENGTH || newMid.length > MAX_LCS_LENGTH) {
    return {
      oldRanges: oldMid.length ? [[prefix, oldText.length - suffix]] : [],
      newRanges: newMid.length ? [[prefix, newText.length - suffix]] : [],
    };
  }

  const { aChanged, bChanged } = lcsDiff(oldMid, newMid);
  return {
    oldRanges: aChanged.map(([s, e]): CharRange => [s + prefix, e + prefix]),
    newRanges: bChanged.map(([s, e]): CharRange => [s + prefix, e + prefix]),
  };
}

// Maps each genuinely-paired removed/added line (same one-to-one pairing rule
// the split view uses) to its counterpart, by object identity. Pairing is cheap;
// comparing the two is not, so that is left to whoever shows the line.
export function pairChangedLines(lines: DiffLine[]): Map<DiffLine, DiffLine> {
  const pairs = new Map<DiffLine, DiffLine>();
  for (const segment of groupHunkLines(lines)) {
    if (segment.kind === "context") continue;
    const max = Math.min(segment.removed.length, segment.added.length);
    for (let j = 0; j < max; j += 1) {
      pairs.set(segment.removed[j], segment.added[j]);
      pairs.set(segment.added[j], segment.removed[j]);
    }
  }
  return pairs;
}

/** The parts of `line` that differ from its counterpart. */
export function changedRanges(line: DiffLine, counterpart: DiffLine | undefined): CharRange[] {
  if (!counterpart) return [];
  return line.origin === "-"
    ? computeIntraLineDiff(line.content, counterpart.content).oldRanges
    : computeIntraLineDiff(counterpart.content, line.content).newRanges;
}
