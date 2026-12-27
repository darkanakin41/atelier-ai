import type { FileDiff, ReviewScope } from "@/lib/gitDiff";
import { isRecord } from "@/lib/isRecord";

/**
 * A line of the new file and its neighbours, nearest first. `repeated` tells
 * that another line of the same diff looked alike when the anchor was taken.
 */
export type CodeAnchor = { code: string; before: string[]; after: string[]; repeated?: boolean };

export type ReviewComment = CodeAnchor & { id: string; path: string; line: number; text: string };

export type DiffReview = {
  notes: string;
  comments: ReviewComment[];
  // File path to what was marked as reviewed, see `reviewedMark`.
  // shortcut: marks of files that left the diff are kept, prune them if a
  // workspace ever collects thousands.
  reviewed: Record<string, string>;
};

/** Workspace id, then root, to its review. */
export type DiffReviews = Record<string, Record<string, DiffReview>>;

/** Where a comment stands in the diff on screen; `drift` says why it has no line there. */
export type PlacedComment = { comment: ReviewComment; line: number; drift: string | null };

export const EMPTY_REVIEW: DiffReview = { notes: "", comments: [], reviewed: {} };

const CONTEXT_LINES = 3;

type LineAnchor = CodeAnchor & { line: number };

function anchorsOf(file: FileDiff): LineAnchor[] {
  return file.hunks.flatMap((hunk) => {
    const lines = hunk.lines.filter((line) => line.newLineno !== null);
    return lines.map((line, i) => ({
      line: line.newLineno!,
      code: line.content,
      before: lines.slice(Math.max(0, i - CONTEXT_LINES), i).map((l) => l.content).reverse(),
      after: lines.slice(i + 1, i + 1 + CONTEXT_LINES).map((l) => l.content),
    }));
  });
}

function sharedStart(a: string[], b: string[]): number {
  const end = a.findIndex((line, i) => line !== b[i]);
  return end === -1 ? a.length : end;
}

// The same text is not enough, as a line such as `}` or `return null;` repeats:
// at least half of the lines around it have to match too. Best match first, then
// the nearest to the anchor's own line.
function matchesOf(anchors: LineAnchor[], anchor: LineAnchor): number[] {
  const around = anchor.before.length + anchor.after.length;
  return anchors
    .filter(({ code }) => code === anchor.code)
    .map(({ line, before, after }) => ({
      line,
      shared: sharedStart(anchor.before, before) + sharedStart(anchor.after, after),
    }))
    .filter(({ shared }) => shared * 2 >= around)
    .sort((a, b) => b.shared - a.shared || Math.abs(a.line - anchor.line) - Math.abs(b.line - anchor.line))
    .map(({ line }) => line);
}

export function anchorAt(file: FileDiff, line: number): CodeAnchor | null {
  const anchors = anchorsOf(file);
  const found = anchors.find((anchor) => anchor.line === line);
  if (!found) return null;
  const { code, before, after } = found;
  return { code, before, after, repeated: matchesOf(anchors, found).length > 1 };
}

// Among look-alikes, a line that is not where it was may be another copy whose
// original is gone, even when only one copy is left. So nothing is picked then.
function findLine(file: FileDiff, comment: ReviewComment): number | null {
  const matches = matchesOf(anchorsOf(file), comment);
  if (matches.length === 0) return null;
  if (matches.length === 1 && !comment.repeated) return matches[0];
  const hasContext = comment.before.length + comment.after.length > 0;
  return hasContext && matches[0] === comment.line ? comment.line : null;
}

function driftOf(file: FileDiff | undefined, scope: ReviewScope): string {
  if (scope === "staged" || scope === "unstaged") return "code changed or not in this scope";
  if (file && file.truncatedFrom != null) return "code changed or past the part shown";
  return scope === "branch" ? "code changed" : "code changed or committed";
}

export function placeComment(comment: ReviewComment, files: FileDiff[] | null, scope: ReviewScope): PlacedComment {
  if (files === null) return { comment, line: comment.line, drift: null };
  const file = files.find((f) => f.path === comment.path);
  const line = file ? findLine(file, comment) : null;
  if (line !== null) return { comment, line, drift: null };
  return { comment, line: comment.line, drift: driftOf(file, scope) };
}

/** False without text hunks (binary, mode change, rename) or with only the first part of them, where an edit would not show. */
export function isReviewable(file: FileDiff): boolean {
  return file.hunks.length > 0 && file.truncatedFrom == null;
}

/** Identifies the changed code of a file, whatever its stage state or line numbers. Null when it is not reviewable. */
export function fingerprintDiff(file: FileDiff): string | null {
  if (!isReviewable(file)) return null;
  const text = file.hunks.map((hunk) => hunk.lines.map((line) => `${line.origin}${line.content}`).join("\n")).join("\n@@\n");
  // FNV-1a
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}:${hash.toString(36)}`;
}

// The staged and unstaged scopes can show a part of a file's changes, so there the content alone proves nothing.
function reviewedIds(file: FileDiff, scope: ReviewScope): string[] {
  const fingerprint = fingerprintDiff(file);
  if (fingerprint === null) return [];
  const isWhole = scope === "all" || scope === "branch";
  return isWhole && file.contentId ? [file.contentId, fingerprint] : [fingerprint];
}

/** What to save for a file marked as reviewed: its content, which "all" and "branch" share, and the changes on screen. */
export function reviewedMark(file: FileDiff, scope: ReviewScope): string | null {
  return reviewedIds(file, scope).join(" ") || null;
}

/** Whether the content or the changes are still those of the mark. An older one holds the changes only. */
export function isReviewed(file: FileDiff, scope: ReviewScope, mark: string | undefined): boolean {
  const saved = mark?.split(" ") ?? [];
  return reviewedIds(file, scope).some((id) => saved.includes(id));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isReviewComment(value: unknown): value is ReviewComment {
  return (
    isRecord(value) &&
    [value.id, value.path, value.text, value.code].every((field) => typeof field === "string") &&
    Number.isInteger(value.line) &&
    isStringArray(value.before) &&
    isStringArray(value.after)
  );
}

function parseReview(value: Record<string, unknown>): DiffReview {
  return {
    notes: typeof value.notes === "string" ? value.notes : "",
    comments: Array.isArray(value.comments) ? value.comments.filter(isReviewComment) : [],
    reviewed: isRecord(value.reviewed)
      ? Object.fromEntries(
          Object.entries(value.reviewed).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
        )
      : {},
  };
}

function parseEntries<T>(value: unknown, parse: (entry: Record<string, unknown>) => T): Record<string, T> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => (isRecord(entry) ? [[key, parse(entry)]] : [])));
}

/** Reads what was saved, dropping any part that is not a valid review. */
export function parseDiffReviews(value: unknown): DiffReviews {
  return parseEntries(value, (roots) => parseEntries(roots, parseReview));
}
