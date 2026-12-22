import { describe, it, expect } from "vitest";
import {
  URL_REGEX,
  buildLineWindow,
  mapIndexToPosition,
  computeTerminalLinks,
  computeTerminalFileLinks,
  FILE_LINE_REGEX,
  embeddedLinkTarget,
  splitLinkTarget,
  type LineInfo,
  type LineReader,
} from "./terminalLinks";

const reader = (lines: LineInfo[]): LineReader => (i) => lines[i];

describe("buildLineWindow", () => {
  it("returns just the anchor row when it is not a continuation of anything", () => {
    const lines: LineInfo[] = [{ text: "hello", isWrapped: false }];
    const w = buildLineWindow(0, 80, reader(lines));
    expect(w).toEqual({ text: "hello", startIndex: 0, lineLengths: [5] });
  });

  it("joins forward across a native isWrapped row", () => {
    const lines: LineInfo[] = [
      { text: "foo", isWrapped: false },
      { text: "bar", isWrapped: true },
    ];
    const w = buildLineWindow(0, 80, reader(lines));
    expect(w).toEqual({ text: "foobar", startIndex: 0, lineLengths: [3, 3] });
  });

  it("joins backward across a native isWrapped row", () => {
    const lines: LineInfo[] = [
      { text: "foo", isWrapped: false },
      { text: "bar", isWrapped: true },
    ];
    const w = buildLineWindow(1, 80, reader(lines));
    expect(w).toEqual({ text: "foobar", startIndex: 0, lineLengths: [3, 3] });
  });

  it("joins forward via the hard-wrap heuristic (previous row fully filled cols)", () => {
    const lines: LineInfo[] = [
      { text: "ab.co", isWrapped: false },
      { text: "m/x", isWrapped: false },
    ];
    const w = buildLineWindow(0, 5, reader(lines));
    expect(w).toEqual({ text: "ab.com/x", startIndex: 0, lineLengths: [5, 3] });
  });

  it("joins backward via the hard-wrap heuristic (previous row fully filled cols)", () => {
    const lines: LineInfo[] = [
      { text: "ab.co", isWrapped: false },
      { text: "m/x", isWrapped: false },
    ];
    const w = buildLineWindow(1, 5, reader(lines));
    expect(w).toEqual({ text: "ab.com/x", startIndex: 0, lineLengths: [5, 3] });
  });

  it("includes a full-width row that contains a space but stops extending past it (forward)", () => {
    const lines: LineInfo[] = [
      { text: "abcde", isWrapped: false },
      { text: "f g h", isWrapped: false },
      { text: "ijklm", isWrapped: false },
    ];
    const w = buildLineWindow(0, 5, reader(lines));
    expect(w).toEqual({ text: "abcdef g h", startIndex: 0, lineLengths: [5, 5] });
  });

  it("includes a full-width row that contains a space but stops extending past it (backward)", () => {
    const lines: LineInfo[] = [
      { text: "abcde", isWrapped: false },
      { text: "f g h", isWrapped: false },
      { text: "ijklm", isWrapped: false },
    ];
    const w = buildLineWindow(2, 5, reader(lines));
    expect(w).toEqual({ text: "f g hijklm", startIndex: 1, lineLengths: [5, 5] });
  });

  it("does not look backward when the anchor row starts with a leading space", () => {
    const lines: LineInfo[] = [
      { text: "abcde", isWrapped: false }, // fills cols=5, would otherwise be a valid backward continuation
      { text: " more", isWrapped: false },
    ];
    const w = buildLineWindow(1, 5, reader(lines));
    expect(w).toEqual({ text: " more", startIndex: 1, lineLengths: [5] });
  });

  it("does not extend forward onto a continuation row that starts with a leading space", () => {
    const lines: LineInfo[] = [
      { text: "abcde", isWrapped: false }, // fills cols=5, so the next row is a continuation candidate
      { text: " more", isWrapped: false },
    ];
    const w = buildLineWindow(0, 5, reader(lines));
    expect(w).toEqual({ text: "abcde", startIndex: 0, lineLengths: [5] });
  });

  it("stops the backward join at the start of the buffer", () => {
    const lines: LineInfo[] = [
      { text: "foo", isWrapped: true },
      { text: "bar", isWrapped: true },
    ];
    const w = buildLineWindow(1, 80, reader(lines));
    expect(w).toEqual({ text: "foobar", startIndex: 0, lineLengths: [3, 3] });
  });

  it("returns undefined when the anchor index is past the end of the buffer", () => {
    expect(buildLineWindow(5, 80, reader([]))).toBeUndefined();
  });

  it("caps the window at MAX_WINDOW_CHARS (2048) instead of joining unboundedly", () => {
    const cols = 10;
    const lines: LineInfo[] = [{ text: "0123456789", isWrapped: false }];
    for (let i = 0; i < 250; i++) lines.push({ text: "abcdefghij", isWrapped: false });

    const w = buildLineWindow(0, cols, reader(lines));
    expect(w).toBeDefined();
    // 1 anchor row + 205 forward rows = 206 rows, 2060 chars, well short of all 251 rows.
    expect(w!.lineLengths.length).toBe(206);
    expect(w!.text.length).toBe(2060);
    expect(w!.lineLengths.length).toBeLessThan(lines.length);
  });

  it("caps the window at MAX_WINDOW_CHARS (2048) when joining backward", () => {
    const cols = 10;
    const lines: LineInfo[] = [];
    for (let i = 0; i < 250; i++) lines.push({ text: "abcdefghij", isWrapped: false });
    lines.push({ text: "0123456789", isWrapped: false });
    const anchorIndex = lines.length - 1;

    const w = buildLineWindow(anchorIndex, cols, reader(lines));
    expect(w).toBeDefined();
    // Same bound as the forward cap: 1 anchor row + 205 backward rows = 206 rows, 2060 chars.
    expect(w!.lineLengths.length).toBe(206);
    expect(w!.text.length).toBe(2060);
    expect(w!.startIndex).toBe(anchorIndex - 205);
  });

  it("joins a 3+ row chain backward and accumulates startIndex correctly", () => {
    const lines: LineInfo[] = [
      { text: "abcde", isWrapped: false },
      { text: "fghij", isWrapped: false },
      { text: "klmno", isWrapped: false },
    ];
    const w = buildLineWindow(2, 5, reader(lines));
    expect(w).toEqual({ text: "abcdefghijklmno", startIndex: 0, lineLengths: [5, 5, 5] });
  });

  it("does not join backward when the real previous row exists but doesn't fill cols", () => {
    const lines: LineInfo[] = [
      { text: "short", isWrapped: false }, // present, but only 5 chars against cols=10
      { text: "helloworld", isWrapped: false },
    ];
    const w = buildLineWindow(1, 10, reader(lines));
    expect(w).toEqual({ text: "helloworld", startIndex: 1, lineLengths: [10] });
  });
});

describe("mapIndexToPosition", () => {
  const startIndex = 2;
  const lineLengths = [5, 3];

  it("maps a charIndex within the first row", () => {
    expect(mapIndexToPosition(startIndex, lineLengths, 2)).toEqual({ row: 2, col: 2 });
  });

  it("maps a charIndex crossing into a later row", () => {
    expect(mapIndexToPosition(startIndex, lineLengths, 6)).toEqual({ row: 3, col: 1 });
  });

  it("rolls forward onto the next row's column 0 at a row boundary when mode is start", () => {
    expect(mapIndexToPosition(startIndex, lineLengths, 5, "start")).toEqual({ row: 3, col: 0 });
  });

  it("stays at the current row's trailing column at a row boundary when mode is end", () => {
    expect(mapIndexToPosition(startIndex, lineLengths, 5, "end")).toEqual({ row: 2, col: 5 });
  });

  it("falls through to a row past the window when charIndex exceeds every row length", () => {
    expect(mapIndexToPosition(startIndex, lineLengths, 100)).toEqual({ row: 4, col: 92 });
  });
});

describe("computeTerminalLinks", () => {
  it("matches a single-line URL with precise start/end coordinates", () => {
    const lines: LineInfo[] = [{ text: "go http://a.io", isWrapped: false }];
    const links = computeTerminalLinks(0, 80, reader(lines));
    expect(links).toEqual([
      {
        text: "http://a.io",
        range: { start: { x: 4, y: 1 }, end: { x: 14, y: 1 } },
      },
    ]);
  });

  it("matches a URL hard-wrapped across two full-width rows", () => {
    const cols = 10;
    const lines: LineInfo[] = [
      { text: "http://exa", isWrapped: false }, // exactly `cols` chars, no trailing space
      { text: "mple.com/xy", isWrapped: false },
    ];
    const links = computeTerminalLinks(0, cols, reader(lines));
    expect(links).toEqual([
      {
        text: "http://example.com/xy",
        range: { start: { x: 1, y: 1 }, end: { x: 11, y: 2 } },
      },
    ]);
  });

  it("does not pull in the next row for a short URL that legitimately doesn't wrap", () => {
    const lines: LineInfo[] = [
      { text: "visit http://short.io now", isWrapped: false },
      { text: "more text here", isWrapped: false },
    ];
    const links = computeTerminalLinks(0, 80, reader(lines));
    expect(links).toEqual([
      {
        text: "http://short.io",
        range: { start: { x: 7, y: 1 }, end: { x: 21, y: 1 } },
      },
    ]);
  });

  it("rejects an auth-spoofed URL that fails the isSafeUrl check", () => {
    const lines: LineInfo[] = [
      { text: "click https://user@real.com@evil.com now", isWrapped: false },
    ];
    const links = computeTerminalLinks(0, 80, reader(lines));
    expect(links).toEqual([]);
  });

  it("rejects a match that URL_REGEX accepts but the URL constructor can't parse", () => {
    const lines: LineInfo[] = [{ text: "see http://[bad host", isWrapped: false }];
    const links = computeTerminalLinks(0, 80, reader(lines));
    expect(links).toEqual([]);
  });

  it("rejects a syntactically-valid URL that contains a non-ASCII code point", () => {
    const lines: LineInfo[] = [{ text: "see http://例え.jp/本 ok", isWrapped: false }];
    expect(computeTerminalLinks(0, 80, reader(lines))).toEqual([]);
  });

  it("returns multiple links found on one row", () => {
    const lines: LineInfo[] = [{ text: "see http://a.io and http://b.io here", isWrapped: false }];
    const links = computeTerminalLinks(0, 80, reader(lines));
    expect(links.map((l) => l.text)).toEqual(["http://a.io", "http://b.io"]);
  });

  it("returns an empty array when no links are present", () => {
    const lines: LineInfo[] = [{ text: "no links here", isWrapped: false }];
    expect(computeTerminalLinks(0, 80, reader(lines))).toEqual([]);
  });

  it("returns an empty array when the anchor row doesn't exist", () => {
    expect(computeTerminalLinks(5, 80, reader([]))).toEqual([]);
  });

  it("accepts a safe URL that includes a username and password", () => {
    const lines: LineInfo[] = [{ text: "go http://user:pass@real.com/x", isWrapped: false }];
    const links = computeTerminalLinks(0, 80, reader(lines));
    expect(links.map((l) => l.text)).toEqual(["http://user:pass@real.com/x"]);
  });

  it("keeps an already-global custom regex as-is", () => {
    const lines: LineInfo[] = [{ text: "see http://a.io and http://b.io here", isWrapped: false }];
    const links = computeTerminalLinks(0, 80, reader(lines), /http:\/\/[^\s]+/g);
    expect(links.map((l) => l.text)).toEqual(["http://a.io", "http://b.io"]);
  });

  it("honors a custom regex argument, adding the g flag when missing", () => {
    // Custom regex only matches `http://`, excluding an `https://` link the
    // default URL_REGEX would also match — proving the passed-in regex (not
    // URL_REGEX) drives matching. It also finds *two* matches from a regex
    // literal with no "g" flag, which only works if the module force-adds "g"
    // (a non-global regex's exec() would otherwise return the same match
    // forever).
    const lines: LineInfo[] = [
      { text: "see http://a.io and http://b.io here", isWrapped: false },
    ];
    const links = computeTerminalLinks(0, 80, reader(lines), /http:\/\/[^\s]+/);
    expect(links.map((l) => l.text)).toEqual(["http://a.io", "http://b.io"]);
  });
});

describe("URL_REGEX", () => {
  it("matches a plain http(s) URL", () => {
    expect(URL_REGEX.test("http://example.com")).toBe(true);
  });
});

describe("computeTerminalFileLinks", () => {
  it("finds a file:line token and maps its range", () => {
    const lines: LineInfo[] = [{ text: "at src/auth/guard.ts:42 in the log", isWrapped: false }];
    const links = computeTerminalFileLinks(0, 80, reader(lines));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ text: "src/auth/guard.ts:42", path: "src/auth/guard.ts", line: 42 });
    expect(links[0].range.start).toEqual({ x: 4, y: 1 });
  });

  it("finds multiple tokens on one row", () => {
    const lines: LineInfo[] = [{ text: "a.ts:1 and b.tsx:2", isWrapped: false }];
    expect(computeTerminalFileLinks(0, 80, reader(lines)).map((l) => l.text)).toEqual(["a.ts:1", "b.tsx:2"]);
  });

  it("does not match a URL with a port", () => {
    const lines: LineInfo[] = [{ text: "see http://example.com:8080/x", isWrapped: false }];
    expect(computeTerminalFileLinks(0, 80, reader(lines))).toEqual([]);
  });

  it("ignores a token without a supported code extension", () => {
    const lines: LineInfo[] = [{ text: "see image.png:12", isWrapped: false }];
    expect(computeTerminalFileLinks(0, 80, reader(lines))).toEqual([]);
  });
});

describe("FILE_LINE_REGEX", () => {
  it("accepts a plain path and line", () => {
    expect(FILE_LINE_REGEX.test("src/a.ts:7")).toBe(true);
  });
});

describe("embeddedLinkTarget", () => {
  it("keeps an ordinary address as it is", () => {
    expect(embeddedLinkTarget("https://example.com:8080/a?b=c#d")).toBe("https://example.com:8080/a?b=c#d");
  });

  it("exposes a lookalike host as punycode", () => {
    expect(embeddedLinkTarget("https://\u0430pple.com/")).toBe("https://xn--pple-43d.com/");
  });

  it("drops credentials that pose as the host", () => {
    expect(embeddedLinkTarget("https://github.com:x@evil.com/")).toBe("https://evil.com/");
  });

  it("escapes direction-override characters", () => {
    expect(embeddedLinkTarget("https://example.com/\u202egpj.exe")).toBe("https://example.com/%E2%80%AEgpj.exe");
  });
});

describe("splitLinkTarget", () => {
  it("separates the host from what follows it", () => {
    expect(splitLinkTarget("https://example.com:8080/a?b=c#d")).toEqual({
      host: "https://example.com:8080",
      rest: "/a?b=c#d",
    });
  });

  it("leaves credentials out of the host", () => {
    expect(splitLinkTarget("https://user:secret@example.com/a")).toEqual({ host: "https://example.com", rest: "/a" });
  });
});
