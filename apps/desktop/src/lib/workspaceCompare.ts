import { computeDiffStat, sumDiffStats, type DiffStat, type FileDiff, type GitDiff } from "@/lib/gitDiff";

export type CompareFile = DiffStat & {
  path: string;
  status: string;
  contentId: string | null;
};

export type DiffLoad =
  | { status: "idle" | "loading"; files: GitDiff; error: null }
  | { status: "ready"; files: GitDiff; error: null }
  | { status: "error"; files: GitDiff; error: unknown };

/** "unknown" when either side's whole content was not read, so nothing is proven. */
export type CompareMatch = "identical" | "different" | "unknown";

export type CompareDelta = { added: number; removed: number };

export type ComparedFile = {
  /** The path on the left when the sides differ. */
  path: string;
  left: CompareFile | null;
  right: CompareFile | null;
  delta: CompareDelta;
  /** Null when only one side changed the file. */
  match: CompareMatch | null;
};

export type WorkspaceComparison = {
  both: ComparedFile[];
  leftOnly: ComparedFile[];
  rightOnly: ComparedFile[];
};

export type CompareTotals = DiffStat & { files: number };

export type CompareSummary = {
  left: CompareTotals;
  right: CompareTotals;
  shared: number;
  identical: number;
  different: number;
  unknown: number;
};

export function summarizeDiffFile(file: FileDiff): CompareFile {
  return { path: file.path, status: file.status, ...computeDiffStat(file), contentId: file.contentId ?? null };
}

function indexByPath(files: CompareFile[]): Map<string, CompareFile> {
  return new Map(files.map((file) => [file.path, file]));
}

function matchOf(left: CompareFile, right: CompareFile): CompareMatch {
  if (left.contentId === null || right.contentId === null) return "unknown";
  return left.contentId === right.contentId ? "identical" : "different";
}

function deltaBetween(left: CompareFile | null, right: CompareFile | null): CompareDelta {
  return {
    added: (right?.added ?? 0) - (left?.added ?? 0),
    removed: (right?.removed ?? 0) - (left?.removed ?? 0),
  };
}

const NO_RENAMES: ReadonlyMap<string, string> = new Map();

/** `renamed` gives the right path of a file that has another path on the left. */
export function compareWorkspaceFiles(
  left: CompareFile[],
  right: CompareFile[],
  renamed: ReadonlyMap<string, string> = NO_RENAMES,
): WorkspaceComparison {
  const leftIndex = indexByPath(left);
  const rightIndex = indexByPath(right);
  for (const [leftPath, rightPath] of renamed) {
    const file = rightIndex.get(rightPath);
    // A path that both sides have is one file, whatever else was renamed.
    if (!file || !leftIndex.has(leftPath) || leftIndex.has(rightPath) || rightIndex.has(leftPath)) continue;
    rightIndex.delete(rightPath);
    rightIndex.set(leftPath, file);
  }
  const both: ComparedFile[] = [];
  const leftOnly: ComparedFile[] = [];
  const rightOnly: ComparedFile[] = [];
  const paths = [...new Set([...leftIndex.keys(), ...rightIndex.keys()])].sort((a, b) => a.localeCompare(b));

  for (const path of paths) {
    const leftFile = leftIndex.get(path) ?? null;
    const rightFile = rightIndex.get(path) ?? null;
    const entry: ComparedFile = {
      path,
      left: leftFile,
      right: rightFile,
      delta: deltaBetween(leftFile, rightFile),
      match: leftFile && rightFile ? matchOf(leftFile, rightFile) : null,
    };
    if (leftFile && rightFile) both.push(entry);
    else if (leftFile) leftOnly.push(entry);
    else rightOnly.push(entry);
  }

  return { both, leftOnly, rightOnly };
}

export function hasStatsDelta(file: ComparedFile): boolean {
  return file.delta.added !== 0 || file.delta.removed !== 0;
}

function totalsFor(entries: ComparedFile[], side: "left" | "right"): CompareTotals {
  const files = entries.flatMap((entry) => entry[side] ?? []);
  return { files: files.length, ...sumDiffStats(files) };
}

export function compareSummary(comparison: WorkspaceComparison): CompareSummary {
  const count = (match: CompareMatch) => comparison.both.filter((file) => file.match === match).length;
  return {
    left: totalsFor([...comparison.both, ...comparison.leftOnly], "left"),
    right: totalsFor([...comparison.both, ...comparison.rightOnly], "right"),
    shared: comparison.both.length,
    identical: count("identical"),
    different: count("different"),
    unknown: count("unknown"),
  };
}
