// xterm's stock WebLinksAddon only stitches a link across rows when xterm's own
// autowrap flag (`isWrapped`) is set on the continuation row. Many TUIs (Claude
// Code included) hard-wrap their own output with real newlines sized to the pane
// width instead of relying on the terminal's autowrap, so the continuation row
// is never flagged `isWrapped` and the addon's regex only ever sees one fragment
// of the link. This reimplements the addon's line-joining logic, additionally
// treating a row that fully occupies every column (no trailing whitespace) as a
// continuation candidate, regardless of the `isWrapped` flag.

export const URL_REGEX =
  /(https?|HTTPS?):[/]{2}[^\s"'!*(){}|\\^<>`]*[^\s"':,.!?{}|\\^~[\]`()<>]/;

const MAX_WINDOW_CHARS = 2048;

export type LineInfo = { text: string; isWrapped: boolean };
export type LineReader = (index: number) => LineInfo | undefined;

export type TerminalLinkRange = {
  start: { x: number; y: number };
  end: { x: number; y: number };
};

export type TerminalLinkMatch = { range: TerminalLinkRange; text: string };

function fillsRow(text: string, cols: number): boolean {
  return text.length >= cols;
}

// A row is a continuation of the one before it if xterm flagged it as
// autowrapped, or if the previous row completely filled the terminal width
// with no trailing whitespace (a hard-wrap boundary at the pane edge).
function isContinuationLine(
  line: LineInfo | undefined,
  prevLine: LineInfo | undefined,
  cols: number,
): boolean {
  if (!line) return false;
  if (line.isWrapped) return true;
  return !!prevLine && fillsRow(prevLine.text, cols);
}

// Walks outward from the anchor in one direction (`step` = +1 forward, -1
// backward), collecting the rows glued to it by continuation. The chain stops
// on: a non-continuation boundary, a boundary whose continuation row begins with
// a space (a word boundary that shouldn't be joined), the MAX_WINDOW_CHARS cap,
// or after including a row that contains a space. Rows are returned in traversal
// order (nearest the anchor first). `upper` is the higher-indexed row of each
// boundary, which is the one that carries the continuation/leading-space
// semantics.
function collectContinuation(
  anchor: LineInfo,
  anchorIndex: number,
  step: 1 | -1,
  cols: number,
  getLine: LineReader,
): string[] {
  const collected: string[] = [];
  let idx = anchorIndex;
  let currentLine = anchor;
  let length = 0;
  for (;;) {
    const candidateIdx = idx + step;
    const candidate = getLine(candidateIdx);
    const upper = step > 0 ? candidate : currentLine;
    const lower = step > 0 ? currentLine : candidate;
    if (!isContinuationLine(upper, lower, cols)) break;
    if (upper!.text[0] === " ") break;
    if (!candidate || length >= MAX_WINDOW_CHARS) break;
    length += candidate.text.length;
    collected.push(candidate.text);
    idx = candidateIdx;
    currentLine = candidate;
    if (candidate.text.includes(" ")) break;
  }
  return collected;
}

export function buildLineWindow(
  anchorIndex: number,
  cols: number,
  getLine: LineReader,
): { text: string; startIndex: number; lineLengths: number[] } | undefined {
  const anchor = getLine(anchorIndex);
  if (!anchor) return undefined;

  const backward = collectContinuation(anchor, anchorIndex, -1, cols, getLine);
  const forward = collectContinuation(anchor, anchorIndex, 1, cols, getLine);

  const lines = [...backward.reverse(), anchor.text, ...forward];

  return {
    text: lines.join(""),
    startIndex: anchorIndex - backward.length,
    lineLengths: lines.map((l) => l.length),
  };
}

// Maps a 0-based character offset into the joined window text back to a
// 0-based (row, col) position. Assumes single-width (ASCII) characters; this
// holds because computeTerminalLinks rejects any match containing a non-ASCII
// code point (a wide/astral char would make 1 JS string char ≠ 1 terminal cell
// and misalign this mapping, and this pure string-based module has no cell data
// to correct for that).
//
// `mode` controls what happens when the offset lands exactly on a row boundary:
// a match "start" is always a real character, so it rolls forward onto column 0
// of the next row; a match "end" is one-past-the-last-char and stays put as the
// trailing boundary of the current row.
export function mapIndexToPosition(
  startIndex: number,
  lineLengths: number[],
  charIndex: number,
  mode: "start" | "end" = "start",
): { row: number; col: number } {
  let row = startIndex;
  let remaining = charIndex;
  for (const len of lineLengths) {
    if (remaining < len || (mode === "end" && remaining === len)) return { row, col: remaining };
    remaining -= len;
    row++;
  }
  return { row, col: remaining };
}

// Guards against auth-prefix spoofing (e.g. `https://real.com@evil.com`) by
// requiring the matched text to actually start with the parsed origin —
// ported from the upstream addon's equivalent check.
function isSafeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const origin = parsed.password && parsed.username
      ? `${parsed.protocol}//${parsed.username}:${parsed.password}@${parsed.host}`
      : parsed.username
        ? `${parsed.protocol}//${parsed.username}@${parsed.host}`
        : `${parsed.protocol}//${parsed.host}`;
    return url.toLocaleLowerCase().startsWith(origin.toLocaleLowerCase());
  } catch {
    return false;
  }
}

// Where an OSC 8 link really goes, in a form safe to show: the parser turns
// lookalike hosts into punycode and escapes direction overrides, and credentials
// (`https://github.com@evil.com`) are dropped because they can pose as the host.
export function embeddedLinkTarget(uri: string): string {
  const url = new URL(uri);
  url.username = "";
  url.password = "";
  return url.href;
}

/** The address a link goes to, cut after its host so that a view can shorten only the rest. */
export function splitLinkTarget(uri: string): { host: string; rest: string } {
  const target = embeddedLinkTarget(uri);
  const host = new URL(target).origin;
  return { host, rest: target.slice(host.length) };
}

export function computeTerminalLinks(
  anchorIndex: number,
  cols: number,
  getLine: LineReader,
  // `regex` exists to let tests drive the g-flag normalization below
  // independently of URL_REGEX; production callers always use the default.
  regex: RegExp = URL_REGEX,
): TerminalLinkMatch[] {
  const window = buildLineWindow(anchorIndex, cols, getLine);
  if (!window) return [];

  const rex = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  const results: TerminalLinkMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = rex.exec(window.text))) {
    const text = match[0];
    // A wide/astral char would break the char-index→cell mapping in
    // mapIndexToPosition (1 JS char ≠ 1 cell) and we have no cell data here, so
    // drop non-ASCII matches rather than emit a misaligned position.
    if (/[^\x00-\x7F]/.test(text)) continue;
    if (!isSafeUrl(text)) continue;

    const start = mapIndexToPosition(window.startIndex, window.lineLengths, match.index);
    const end = mapIndexToPosition(window.startIndex, window.lineLengths, match.index + text.length, "end");

    results.push({
      text,
      range: {
        start: { x: start.col + 1, y: start.row + 1 },
        end: { x: end.col, y: end.row + 1 },
      },
    });
  }
  return results;
}

// `src/auth/guard.ts:42` (optionally `:42:7`) in agent output. The leading
// boundary keeps it from matching inside a URL or a longer path token.
export const FILE_LINE_REGEX =
  /(?:^|[\s("'`])((?:[\w.-]+\/)*[\w.-]+\.(?:[cm]?[jt]sx?|json|md|css|scss|html|py|rs|go|java|rb|php|yml|yaml|toml|sh|sql)):(\d+)(?::\d+)?/g;

export type TerminalFileLinkMatch = TerminalLinkMatch & { path: string; line: number };

export function computeTerminalFileLinks(
  anchorIndex: number,
  cols: number,
  getLine: LineReader,
  regex: RegExp = FILE_LINE_REGEX,
): TerminalFileLinkMatch[] {
  const window = buildLineWindow(anchorIndex, cols, getLine);
  if (!window) return [];

  const rex = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : `${regex.flags}g`);
  const results: TerminalFileLinkMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = rex.exec(window.text))) {
    const path = match[1];
    const line = Number.parseInt(match[2], 10);
    if (!path || !Number.isFinite(line) || line < 1) continue;
    const raw = match[0];
    if (raw.includes("://")) continue;
    const text = `${path}:${line}`;
    if (/[^\x00-\x7F]/.test(text)) continue;
    const startIndex = match.index + raw.indexOf(path);
    const start = mapIndexToPosition(window.startIndex, window.lineLengths, startIndex);
    const end = mapIndexToPosition(window.startIndex, window.lineLengths, startIndex + text.length, "end");
    results.push({
      text,
      path,
      line,
      range: {
        start: { x: start.col + 1, y: start.row + 1 },
        end: { x: end.col, y: end.row + 1 },
      },
    });
  }
  return results;
}
