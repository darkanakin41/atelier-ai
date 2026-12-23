import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const { visibleRows } = vi.hoisted(() => ({ visibleRows: { current: Infinity } }));
vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return {
    useVirtualizer: (options: Parameters<typeof mockUseVirtualizer>[0]) =>
      mockUseVirtualizer({ ...options, count: Math.min(options.count, visibleRows.current) }),
  };
});

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn() }));
vi.mock("@/lib/highlight", async () => {
  const actual = await vi.importActual<typeof import("@/lib/highlight")>("@/lib/highlight");
  return { ...actual, getHljs: mockGetHljs };
});

import { DiffHunkList } from "./DiffHunkList";
import { measureElementMock } from "@/test/mockReactVirtual";
import * as diffLineDiff from "@/lib/diffLineDiff";
import type { DiffHunk } from "@/lib/gitDiff";

const fakeHljs = {
  highlight: (code: string) => ({ value: `<span class="hljs-mock">${code}</span>` }),
};

beforeEach(() => {
  mockGetHljs.mockReset().mockResolvedValue(fakeHljs);
  measureElementMock.mockClear();
});

const hunk: DiffHunk = {
  header: "@@ -1,3 +1,4 @@",
  lines: [
    { origin: " ", content: "fn main() {", oldLineno: 1, newLineno: 1 },
    { origin: "-", content: "    old_line();", oldLineno: 2, newLineno: null },
    { origin: "+", content: "    new_line();", oldLineno: null, newLineno: 2 },
    { origin: "+", content: "    another_line();", oldLineno: null, newLineno: 3 },
  ],
};

describe("DiffHunkList", () => {
  it("renders the hunk header", () => {
    render(<DiffHunkList hunks={[hunk]} layout="unified" />);
    expect(screen.getByText("@@ -1,3 +1,4 @@")).toBeInTheDocument();
  });

  it("unified mode renders every line in order", () => {
    render(<DiffHunkList hunks={[hunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toHaveTextContent("fn main() {");
    expect(lines[1]).toHaveTextContent("old_line();");
    expect(lines[2]).toHaveTextContent("new_line();");
    expect(lines[3]).toHaveTextContent("another_line();");
  });

  it("wires each virtualized row's ref to measureElement and tags it with data-index, so heights are measured rather than fixed", () => {
    const { container } = render(<DiffHunkList hunks={[hunk]} layout="unified" />);
    const rows = container.querySelectorAll("[data-index]");
    // hunk header + 4 lines = 5 rows
    expect(rows).toHaveLength(5);
    rows.forEach((row, i) => expect(row.getAttribute("data-index")).toBe(String(i)));
    expect(measureElementMock).toHaveBeenCalled();
    expect(measureElementMock.mock.calls.length).toBeGreaterThanOrEqual(rows.length);
  });

  it("flattens every hunk's header and lines into one continuous list, in order", () => {
    const secondHunk: DiffHunk = {
      header: "@@ -10,1 +11,1 @@",
      lines: [{ origin: " ", content: "second hunk line", oldLineno: 10, newLineno: 11 }],
    };
    render(<DiffHunkList hunks={[hunk, secondHunk]} layout="unified" />);
    expect(screen.getByText("@@ -1,3 +1,4 @@")).toBeInTheDocument();
    expect(screen.getByText("@@ -10,1 +11,1 @@")).toBeInTheDocument();
    expect(screen.getAllByTestId("diff-line-unified")).toHaveLength(5);
    expect(screen.getByText("second hunk line")).toBeInTheDocument();
  });

  it("split mode aligns removed and added lines into two columns padding the shorter side", () => {
    render(<DiffHunkList hunks={[hunk]} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    // context line (row 0), then one -/+ pair (row 1), then a +/blank pair (row 2)
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("fn main() {");
    expect(rows[1]).toHaveTextContent("old_line();");
    expect(rows[1]).toHaveTextContent("new_line();");
    expect(rows[2]).toHaveTextContent("another_line();");
  });

  it("split mode does not render a left-column pair for an added-only trailing line", () => {
    render(<DiffHunkList hunks={[hunk]} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    const lastRowLeftCell = rows[2].querySelector('[data-testid="diff-split-left"]');
    expect(lastRowLeftCell).toHaveTextContent("");
  });

  it("split mode renders an add-only hunk with empty left cells and content on the right", () => {
    const addOnlyHunk: DiffHunk = {
      header: "@@ -0,0 +1,3 @@",
      lines: [
        { origin: "+", content: "    first_added();", oldLineno: null, newLineno: 1 },
        { origin: "+", content: "    second_added();", oldLineno: null, newLineno: 2 },
        { origin: "+", content: "    third_added();", oldLineno: null, newLineno: 3 },
      ],
    };
    render(<DiffHunkList hunks={[addOnlyHunk]} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    expect(rows).toHaveLength(3);
    const contents = ["first_added();", "second_added();", "third_added();"];
    rows.forEach((row, i) => {
      const left = row.querySelector('[data-testid="diff-split-left"]');
      const right = row.querySelector('[data-testid="diff-split-right"]');
      expect(left).toHaveTextContent("");
      expect(right).toHaveTextContent(contents[i]);
    });
  });

  it("split mode renders a remove-only hunk with content on the left and empty right cells", () => {
    const removeOnlyHunk: DiffHunk = {
      header: "@@ -1,3 +0,0 @@",
      lines: [
        { origin: "-", content: "    first_removed();", oldLineno: 1, newLineno: null },
        { origin: "-", content: "    second_removed();", oldLineno: 2, newLineno: null },
        { origin: "-", content: "    third_removed();", oldLineno: 3, newLineno: null },
      ],
    };
    render(<DiffHunkList hunks={[removeOnlyHunk]} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    expect(rows).toHaveLength(3);
    const contents = ["first_removed();", "second_removed();", "third_removed();"];
    rows.forEach((row, i) => {
      const left = row.querySelector('[data-testid="diff-split-left"]');
      const right = row.querySelector('[data-testid="diff-split-right"]');
      expect(left).toHaveTextContent(contents[i]);
      expect(right).toHaveTextContent("");
    });
  });

  it("renders old and new line numbers in the unified gutter", () => {
    render(<DiffHunkList hunks={[hunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0]).toHaveTextContent("1"); // context line: old 1, new 1
    expect(lines[1]).toHaveTextContent("2"); // removed line: old 2
    expect(lines[2]).toHaveTextContent("2"); // added line: new 2
    expect(lines[3]).toHaveTextContent("3"); // added line: new 3
  });

  it("renders only the old line number in the split-view left column", () => {
    render(<DiffHunkList hunks={[hunk]} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    const left = rows[1].querySelector('[data-testid="diff-split-left"]');
    expect(left).toHaveTextContent("2");
  });

  it("renders the -/+ origin glyph in each split cell, not just colour", () => {
    render(<DiffHunkList hunks={[hunk]} layout="split" />);
    const rows = screen.getAllByTestId("diff-split-row");
    const removedLeft = rows[1].querySelector('[data-testid="diff-split-left"] [data-testid="diff-origin-glyph"]');
    const addedRight = rows[1].querySelector('[data-testid="diff-split-right"] [data-testid="diff-origin-glyph"]');
    expect(removedLeft).toHaveTextContent("-");
    expect(addedRight).toHaveTextContent("+");
  });

  it("renders an empty origin glyph cell on the padded left side", () => {
    const { container } = render(<DiffHunkList hunks={[hunk]} layout="split" />);
    const rows = within(container).getAllByTestId("diff-split-row");
    const emptyLeftGlyph = rows[2].querySelector('[data-testid="diff-split-left"] [data-testid="diff-origin-glyph"]');
    expect(emptyLeftGlyph).toBeEmptyDOMElement();
  });

  it("renders an empty origin glyph cell on the padded right side", () => {
    const removeOnlyHunk: DiffHunk = {
      header: "@@ -1,1 +0,0 @@",
      lines: [{ origin: "-", content: "gone_line();", oldLineno: 1, newLineno: null }],
    };
    const { container } = render(<DiffHunkList hunks={[removeOnlyHunk]} layout="split" />);
    const rows = within(container).getAllByTestId("diff-split-row");
    const emptyRightGlyph = rows[0].querySelector('[data-testid="diff-split-right"] [data-testid="diff-origin-glyph"]');
    expect(emptyRightGlyph).toBeEmptyDOMElement();
  });

  it("applies syntax highlighting once getHljs resolves, given a path", async () => {
    render(<DiffHunkList hunks={[hunk]} layout="unified" path="main.rs" />);
    await waitFor(() => expect(mockGetHljs).toHaveBeenCalled());
    await waitFor(() => {
      const lines = screen.getAllByTestId("diff-line-unified");
      expect(lines[0].querySelector(".hljs-mock")).toBeInTheDocument();
    });
  });

  it("does not load hljs when no path is given", () => {
    render(<DiffHunkList hunks={[hunk]} layout="unified" />);
    expect(mockGetHljs).not.toHaveBeenCalled();
  });

  it("wraps the differing range of a paired -/+ line in a <mark>", () => {
    const pairHunk: DiffHunk = {
      header: "@@ -1,1 +1,1 @@",
      lines: [
        { origin: "-", content: "const x = old_value;", oldLineno: 1, newLineno: null },
        { origin: "+", content: "const x = new_value;", oldLineno: null, newLineno: 1 },
      ],
    };
    render(<DiffHunkList hunks={[pairHunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0].querySelector("mark")).toHaveTextContent("old");
    expect(lines[1].querySelector("mark")).toHaveTextContent("new");
  });

  it("does not mark unpaired removed-only lines", () => {
    const removeOnlyHunk: DiffHunk = {
      header: "@@ -1,1 +0,0 @@",
      lines: [{ origin: "-", content: "gone_line();", oldLineno: 1, newLineno: null }],
    };
    render(<DiffHunkList hunks={[removeOnlyHunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0].querySelector("mark")).not.toBeInTheDocument();
  });

  it("does not pair a removed line in one hunk with an added line in a different hunk", () => {
    const removeOnlyHunk: DiffHunk = {
      header: "@@ -1,1 +0,0 @@",
      lines: [{ origin: "-", content: "gone_line();", oldLineno: 1, newLineno: null }],
    };
    const addOnlyHunk: DiffHunk = {
      header: "@@ -0,0 +5,1 @@",
      lines: [{ origin: "+", content: "new_line();", oldLineno: null, newLineno: 5 }],
    };
    render(<DiffHunkList hunks={[removeOnlyHunk, addOnlyHunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0].querySelector("mark")).not.toBeInTheDocument();
    expect(lines[1].querySelector("mark")).not.toBeInTheDocument();
  });

  it("uses the destructive accent for the removed line's mark and the pulse accent for the added line's mark", () => {
    const pairHunk: DiffHunk = {
      header: "@@ -1,1 +1,1 @@",
      lines: [
        { origin: "-", content: "const x = old_value;", oldLineno: 1, newLineno: null },
        { origin: "+", content: "const x = new_value;", oldLineno: null, newLineno: 1 },
      ],
    };
    render(<DiffHunkList hunks={[pairHunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0].querySelector("mark")?.className).toContain("bg-destructive");
    expect(lines[1].querySelector("mark")?.className).toContain("bg-pulse");
  });

  it("marks every genuine pair in a hunk with two or more matched removed/added lines", () => {
    const multiPairHunk: DiffHunk = {
      header: "@@ -1,2 +1,2 @@",
      lines: [
        { origin: "-", content: "const a = 1;", oldLineno: 1, newLineno: null },
        { origin: "-", content: "const b = 2;", oldLineno: 2, newLineno: null },
        { origin: "+", content: "const a = 9;", oldLineno: null, newLineno: 1 },
        { origin: "+", content: "const b = 8;", oldLineno: null, newLineno: 2 },
      ],
    };
    render(<DiffHunkList hunks={[multiPairHunk]} layout="unified" />);
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0].querySelector("mark")).toHaveTextContent("1");
    expect(lines[1].querySelector("mark")).toHaveTextContent("2");
    expect(lines[2].querySelector("mark")).toHaveTextContent("9");
    expect(lines[3].querySelector("mark")).toHaveTextContent("8");
  });

  it("does not highlight a line again on a re-render with the same hunks", async () => {
    const highlight = vi.fn(fakeHljs.highlight);
    mockGetHljs.mockResolvedValue({ highlight });
    const hunks = [hunk];
    const { rerender } = render(<DiffHunkList hunks={hunks} layout="unified" path="src/main.rs" />);
    await waitFor(() => expect(highlight).toHaveBeenCalledTimes(4));
    const shown = screen.getByText("fn main() {");
    rerender(<DiffHunkList hunks={hunks} layout="unified" path="src/main.rs" comments={[{ line: 1 }]} />);
    expect(highlight).toHaveBeenCalledTimes(4);
    expect(screen.getByText("fn main() {")).toBe(shown);
    rerender(<DiffHunkList hunks={[{ ...hunk, lines: hunk.lines.slice(0, 1) }]} layout="unified" path="src/main.rs" />);
    expect(highlight).toHaveBeenCalledTimes(5);
  });

  it("compares only the lines on screen", () => {
    const spy = vi.spyOn(diffLineDiff, "changedRanges");
    visibleRows.current = 3;
    render(<DiffHunkList hunks={[hunk]} layout="unified" />);
    visibleRows.current = Infinity;
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("shows its note above the lines", () => {
    render(<DiffHunkList hunks={[hunk]} layout="unified" note="Only a part." />);
    expect(screen.getByText("Only a part.")).toBeInTheDocument();
  });

  it("stays unhighlighted without throwing when getHljs rejects", async () => {
    mockGetHljs.mockReset().mockRejectedValue(new Error("failed to load"));
    render(<DiffHunkList hunks={[hunk]} layout="unified" path="main.rs" />);
    await waitFor(() => expect(mockGetHljs).toHaveBeenCalled());
    const lines = screen.getAllByTestId("diff-line-unified");
    expect(lines[0].querySelector(".hljs-mock")).not.toBeInTheDocument();
    expect(lines[0]).toHaveTextContent("fn main() {");
  });

  describe("line comments", () => {
    it("calls onCommentRequest with the line's new line number", () => {
      const onCommentRequest = vi.fn();
      render(<DiffHunkList hunks={[hunk]} layout="unified" onCommentRequest={onCommentRequest} />);
      fireEvent.click(screen.getByRole("button", { name: "Comment on line 3" }));
      expect(onCommentRequest).toHaveBeenCalledWith(3);
    });

    it("renders no comment controls when no request handler is provided", () => {
      render(<DiffHunkList hunks={[hunk]} layout="unified" />);
      expect(screen.queryByRole("button", { name: /comment on line/i })).not.toBeInTheDocument();
    });

    it("renders no comment control on a removed line, which has no line in the new file", () => {
      render(<DiffHunkList hunks={[hunk]} layout="unified" onCommentRequest={vi.fn()} />);
      const removedRow = screen.getAllByTestId("diff-line-unified")[1];
      expect(removedRow).toHaveTextContent("old_line();");
      expect(within(removedRow).queryByRole("button", { name: /comment on line/i })).not.toBeInTheDocument();
    });

    it("shows how many comments a line already has", () => {
      render(<DiffHunkList hunks={[hunk]} layout="unified" comments={[{ line: 2 }, { line: 2 }]} onCommentRequest={vi.fn()} />);
      expect(screen.getByTestId("diff-comment-count-2")).toHaveTextContent("2");
    });

    it("uses the right-hand column in split view, where the new line number lives", () => {
      const onCommentRequest = vi.fn();
      render(<DiffHunkList hunks={[hunk]} layout="split" onCommentRequest={onCommentRequest} />);
      const rows = screen.getAllByTestId("diff-split-row");
      const left = within(rows[1].querySelector('[data-testid="diff-split-left"]') as HTMLElement);
      const right = within(rows[1].querySelector('[data-testid="diff-split-right"]') as HTMLElement);
      expect(left.queryByRole("button", { name: /comment on line/i })).not.toBeInTheDocument();
      fireEvent.click(right.getByRole("button", { name: "Comment on line 2" }));
      expect(onCommentRequest).toHaveBeenCalledWith(2);
    });
  });

  describe("hunk selection", () => {
    const secondHunk: DiffHunk = {
      header: "@@ -10,1 +11,1 @@",
      lines: [{ origin: " ", content: "second hunk line", oldLineno: 10, newLineno: 11 }],
    };

    it("renders one include/exclude toggle per hunk header", () => {
      render(<DiffHunkList hunks={[hunk, secondHunk]} layout="unified" selectedHunks={new Set([1])} onToggleHunk={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Include hunk 1 in review" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByRole("button", { name: "Exclude hunk 2 in review" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("@@ -1,3 +1,4 @@")).toBeInTheDocument();
      expect(screen.getByText("@@ -10,1 +11,1 @@")).toBeInTheDocument();
    });

    it("calls onToggleHunk with the hunk's index", () => {
      const onToggleHunk = vi.fn();
      render(<DiffHunkList hunks={[hunk, secondHunk]} layout="unified" onToggleHunk={onToggleHunk} />);
      fireEvent.click(screen.getByRole("button", { name: "Include hunk 2 in review" }));
      expect(onToggleHunk).toHaveBeenCalledWith(1);
    });

    it("renders no hunk toggles when no handler is provided", () => {
      render(<DiffHunkList hunks={[hunk, secondHunk]} layout="unified" />);
      expect(screen.queryByRole("button", { name: /hunk \d+ in review/i })).not.toBeInTheDocument();
    });
  });
});
