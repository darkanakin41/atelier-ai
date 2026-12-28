import { describe, it, expect } from "vitest";
import type { DiffHunk, FileDiff } from "@/lib/gitDiff";
import { anchorAt, fingerprintDiff, isReviewed, parseDiffReviews, placeComment, reviewedMark, type ReviewComment } from "./diffReview";

const hunkOf = (code: string[], start = 1): DiffHunk => ({
  header: `@@ -0,0 +${start},${code.length} @@`,
  lines: code.map((content, i) => ({ origin: "+", content, oldLineno: null, newLineno: start + i })),
});
const fileOf = (...hunks: DiffHunk[]): FileDiff => ({ path: "a.ts", status: "M", staged: false, hunks });

const CODE = ["one", "two", "three", "target", "five", "six", "seven"];
const edited = (i: number) => CODE.map((line, j) => (i === j ? "edited" : line));
const commentOn = (code: string[], line: number): ReviewComment => ({
  ...anchorAt(fileOf(hunkOf(code)), line)!,
  id: "c1",
  path: "a.ts",
  line,
  text: "Look here.",
});
const place = (comment: ReviewComment, code: string[], start = 1) =>
  placeComment(comment, [fileOf(hunkOf(code, start))], "all");

describe("anchorAt", () => {
  it("captures the line and up to three neighbours each side, nearest first", () => {
    expect(anchorAt(fileOf(hunkOf(["zero", ...CODE, "eight"])), 5)).toEqual({
      code: "target",
      before: ["three", "two", "one"],
      after: ["five", "six", "seven"],
      repeated: false,
    });
  });

  it("skips removed lines", () => {
    const hunk = hunkOf(["a", "b"]);
    hunk.lines.splice(1, 0, { origin: "-", content: "gone", oldLineno: 1, newLineno: null });
    expect(anchorAt(fileOf(hunk), 2)).toEqual({ code: "b", before: ["a"], after: [], repeated: false });
  });

  it("returns null for a line outside the diff", () => {
    expect(anchorAt(fileOf(hunkOf(CODE)), 99)).toBeNull();
  });
});

describe("placeComment", () => {
  const comment = commentOn(CODE, 4);

  it("follows the code when it moves", () => {
    expect(place(comment, CODE, 40)).toEqual({ comment, line: 43, drift: null });
  });

  it("still finds the line when only the code on one side changed", () => {
    expect(place(comment, ["one", "two", "THREE", "target", "five", "six", "seven"])).toMatchObject({ line: 4, drift: null });
  });

  it("says the code changed when the line itself was edited", () => {
    expect(place(comment, edited(3))).toEqual({ comment, line: 4, drift: "code changed or committed" });
  });

  it("does not jump to another copy of the same text", () => {
    const brace = commentOn(["if (a) {", "  run();", "}", "", "next();"], 3);
    expect(place(brace, ["if (a) {", "  run();", "", "next();", "while (b) {", "}", "", "last();"])).toMatchObject({
      drift: "code changed or committed",
    });
  });

  it("stays on its line among copies, but does not pick one elsewhere", () => {
    const twice = [...CODE, ...CODE];
    expect(place(commentOn(twice, 4), twice)).toMatchObject({ line: 4, drift: null });
    expect(place(commentOn(twice, 11), twice)).toMatchObject({ line: 11, drift: null });
    expect(place(commentOn(twice, 4), ["new top", ...twice])).toMatchObject({ line: 4, drift: "code changed or committed" });
  });

  it("does not stay on its line when another copy matches better", () => {
    expect(place(comment, ["one", "two", "X", "target", "five", "six", "seven", ...CODE])).toMatchObject({
      drift: "code changed or committed",
    });
  });

  it("does not take the one copy left for a deleted line", () => {
    const twice = [...CODE, ...CODE];
    expect(place(commentOn(twice, 4), twice.filter((_, i) => i !== 3))).toMatchObject({ line: 4, drift: "code changed or committed" });
  });

  it("does not choose between copies when nothing around the line tells them apart", () => {
    const files = [fileOf(hunkOf(["only"]), hunkOf(["only"], 9))];
    expect(placeComment(commentOn(["only"], 1), files, "all").drift).toBe("code changed or committed");
  });

  it("matches a line that has no neighbours on its text alone", () => {
    expect(place(commentOn(["only"], 1), ["only"], 7)).toMatchObject({ line: 7, drift: null });
  });

  it("names the other reasons a comment can have no line", () => {
    expect(placeComment(comment, [], "all").drift).toBe("code changed or committed");
    expect(placeComment(comment, [], "branch").drift).toBe("code changed");
    expect(placeComment(comment, [], "staged").drift).toBe("code changed or not in this scope");
  });

  it("keeps the last known line while no diff is loaded", () => {
    expect(placeComment(comment, null, "all")).toEqual({ comment, line: 4, drift: null });
  });
});

describe("placeComment in a file shown in part", () => {
  it("says that the code may be past the part shown", () => {
    const cut = { ...fileOf(hunkOf(CODE.slice(0, 2))), truncatedFrom: CODE.length };
    expect(placeComment(commentOn(CODE, 4), [cut], "all").drift).toBe("code changed or past the part shown");
  });
});

describe("isReviewed", () => {
  const uncommitted: FileDiff = { ...fileOf(hunkOf(["five"])), contentId: "aaa" };
  const sinceBase: FileDiff = { ...fileOf(hunkOf(CODE)), contentId: "aaa" };

  it("carries a mark between the all and branch scopes while the content is the same", () => {
    expect(isReviewed(sinceBase, "branch", reviewedMark(uncommitted, "all")!)).toBe(true);
    expect(isReviewed(uncommitted, "all", reviewedMark(sinceBase, "branch")!)).toBe(true);
    expect(isReviewed({ ...sinceBase, contentId: "bbb" }, "branch", reviewedMark(uncommitted, "all")!)).toBe(false);
  });

  it("does not take a part of a file's changes for all of them", () => {
    expect(isReviewed(sinceBase, "all", reviewedMark(uncommitted, "unstaged")!)).toBe(false);
    expect(isReviewed(uncommitted, "unstaged", reviewedMark(sinceBase, "all")!)).toBe(false);
  });

  it("goes by the changes alone when the content is not known, and for a mark saved before it was kept", () => {
    expect(isReviewed({ ...sinceBase, contentId: "bbb" }, "all", fingerprintDiff(sinceBase)!)).toBe(true);
    expect(isReviewed({ ...sinceBase, contentId: null }, "all", reviewedMark(sinceBase, "all")!)).toBe(true);
    expect(isReviewed({ ...uncommitted, contentId: null }, "all", reviewedMark(sinceBase, "all")!)).toBe(false);
  });

  it("is never true for a file that cannot be marked", () => {
    const binary = { ...fileOf(), contentId: "aaa" };
    expect(reviewedMark(binary, "all")).toBeNull();
    expect(isReviewed(binary, "all", "aaa")).toBe(false);
    expect(isReviewed(sinceBase, "all", undefined)).toBe(false);
  });
});

describe("fingerprintDiff", () => {
  const file = fileOf(hunkOf(CODE));

  it("ignores the stage state, the status and line numbers", () => {
    expect(fingerprintDiff({ ...fileOf(hunkOf(CODE, 30)), staged: true, partlyStaged: true, status: "A" })).toBe(fingerprintDiff(file));
  });

  it("changes with the code, the line origin and the hunk split", () => {
    const removed = hunkOf(CODE);
    removed.lines[0] = { ...removed.lines[0], origin: "-" };
    const others = [
      fileOf(hunkOf(edited(0))),
      fileOf(removed),
      fileOf(hunkOf(CODE.slice(0, 3)), hunkOf(CODE.slice(3), 20)),
    ];
    expect(new Set([file, ...others].map(fingerprintDiff)).size).toBe(4);
  });

  it("is null without text hunks, where a change would not show", () => {
    expect(fingerprintDiff(fileOf())).toBeNull();
  });

  it("is null for a file shown in part, where a change past the end would not show", () => {
    expect(fingerprintDiff({ ...file, truncatedFrom: 9000 })).toBeNull();
  });
});

describe("parseDiffReviews", () => {
  it("accepts a comment saved without the repeated flag", () => {
    const { repeated: _repeated, ...comment } = commentOn(CODE, 4);
    const saved = { ws: { "/p:": { notes: "", comments: [comment], reviewed: {} } } };
    expect(parseDiffReviews(saved)).toEqual(saved);
  });

  const valid = { notes: "Fine.", comments: [commentOn(CODE, 4)], reviewed: { "a.ts": "1:x" } };

  it("returns valid reviews unchanged", () => {
    expect(parseDiffReviews({ ws: { "/p:": valid } })).toEqual({ ws: { "/p:": valid } });
  });

  it.each([null, "text", 3, []])("reads %j as no reviews", (value) => {
    expect(parseDiffReviews(value)).toEqual({});
  });

  it("drops workspaces and roots that are not objects", () => {
    expect(parseDiffReviews({ bad: "x", ws: { "/bad": 1, "/p:": valid } })).toEqual({ ws: { "/p:": valid } });
  });

  it("falls back per field", () => {
    expect(parseDiffReviews({ ws: { "/p:": { notes: 1, comments: "x", reviewed: [] } } })).toEqual({
      ws: { "/p:": { notes: "", comments: [], reviewed: {} } },
    });
  });

  it("drops only the invalid comments and reviewed marks", () => {
    const [comment] = valid.comments;
    const comments = [
      null,
      { ...comment, id: 1 },
      { ...comment, path: undefined },
      { ...comment, text: 1 },
      { ...comment, code: null },
      { ...comment, line: "4" },
      { ...comment, before: undefined },
      { ...comment, after: [1] },
      comment,
    ];
    const parsed = parseDiffReviews({ ws: { "/p:": { ...valid, comments, reviewed: { "a.ts": "1:x", "b.ts": 2 } } } });
    expect(parsed).toEqual({ ws: { "/p:": valid } });
  });
});
