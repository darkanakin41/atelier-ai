import type { DiffScope, FileDiff } from "@/lib/gitDiff";
import { isRecord } from "@/lib/isRecord";

/** A line of the new file and its neighbours, nearest first. */
export type CodeAnchor = { code: string; before: string[]; after: string[] };

export type ReviewComment = CodeAnchor & { id: string; path: string; line: number; text: string };

export type DiffReview = {
  notes: string;
  comments: ReviewComment[];
  // File path to the fingerprint of the diff that was marked as reviewed.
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

function anchorsOf(file: FileDiff): (CodeAnchor & { line: number })[] {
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

export function anchorAt(file: FileDiff, line: number): CodeAnchor | null {
  const found = anchorsOf(file).find((anchor) => anchor.line === line);
  return found ? { code: found.code, before: found.before, after: found.after } : null;
}

function sharedStart(a: string[], b: string[]): number {
  const end = a.findIndex((line, i) => line !== b[i]);
  return end === -1 ? a.length : end;
}

// The same text is not enough: a line such as `}` or `return null;` repeats, and
// a comment must not jump to another copy once its own line is gone. So at least
// half of the lines around it have to match too.
function findLine(file: FileDiff, comment: ReviewComment): number | null {
  const around = comment.before.length + comment.after.length;
  const matches = anchorsOf(file)
    .filter((anchor) => anchor.code === comment.code)
    .map((anchor) => ({
      line: anchor.line,
      shared: sharedStart(comment.before, anchor.before) + sharedStart(comment.after, anchor.after),
    }))
    .filter(({ shared }) => shared * 2 >= around)
    .sort((a, b) => b.shared - a.shared || Math.abs(a.line - comment.line) - Math.abs(b.line - comment.line));
  return matches[0]?.line ?? null;
}

export function placeComment(comment: ReviewComment, files: FileDiff[] | null, scope: DiffScope): PlacedComment {
  if (files === null) return { comment, line: comment.line, drift: null };
  const file = files.find((f) => f.path === comment.path);
  const line = file ? findLine(file, comment) : null;
  if (line !== null) return { comment, line, drift: null };
  const drift =
    scope !== "all" ? "code changed or not in this scope" : file ? "code changed" : "code changed or committed";
  return { comment, line: comment.line, drift };
}

/** Identifies the changed code of a file, whatever its stage state or line numbers. */
export function fingerprintDiff(file: FileDiff): string {
  const text = file.hunks.map((hunk) => hunk.lines.map((line) => `${line.origin}${line.content}`).join("\n")).join("\n@@\n");
  // FNV-1a
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${text.length}:${hash.toString(36)}`;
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
