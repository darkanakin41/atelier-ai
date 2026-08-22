import { describe, it, expect, vi } from "vitest";
import { buildLineHtml } from "./diffLineHtml";
import type { Hljs } from "@/lib/highlight";

const MARK_CLASS = "diff-mark";

function fakeHljs(highlight: (code: string) => string): Hljs {
  return { highlight: (code: string) => ({ value: highlight(code) }) } as unknown as Hljs;
}

describe("buildLineHtml", () => {
  it("escapes plain text when no hljs is available and there are no ranges", () => {
    const html = buildLineHtml(null, undefined, "const x = 1;", [], MARK_CLASS);
    expect(html).toBe("const x = 1;");
  });

  it("escapes HTML-significant characters when no hljs is available", () => {
    const html = buildLineHtml(null, undefined, `<script>&"x"</script>`, [], MARK_CLASS);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.querySelector("script")).toBeNull();
  });

  it("highlights the whole line once via hljs rather than per-segment", () => {
    const hljs = fakeHljs((code) => `<span class="hljs-string">${code}</span>`);
    const html = buildLineHtml(hljs, "typescript", `const s = "abc";`, [[10, 15]], MARK_CLASS);
    // the whole line was tokenized as one string span, not split into fragments
    expect(html).toContain('<span class="hljs-string">');
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.textContent).toBe(`const s = "abc";`);
  });

  it("wraps the diff range in a <mark> without hljs", () => {
    const html = buildLineHtml(null, undefined, "const x = old_value;", [[10, 13]], MARK_CLASS);
    const container = document.createElement("div");
    container.innerHTML = html;
    const mark = container.querySelector("mark");
    expect(mark).not.toBeNull();
    expect(mark).toHaveTextContent("old");
    expect(mark?.className).toBe(MARK_CLASS);
    expect(container.textContent).toBe("const x = old_value;");
  });

  it("wraps a diff range that spans a token boundary inside the highlighted HTML", () => {
    // simulates hljs splitting "constX" into two spans, with a diff range that
    // straddles both — the mark must be applied without corrupting either span
    const hljs = fakeHljs(() => `<span class="a">cons</span><span class="b">tX</span>`);
    const html = buildLineHtml(hljs, "typescript", "constX", [[3, 5]], MARK_CLASS);
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.textContent).toBe("constX");
    const marks = container.querySelectorAll("mark");
    expect(marks.length).toBe(2);
    expect(Array.from(marks).map((m) => m.textContent).join("")).toBe("st");
    expect(container.querySelectorAll("span.a").length).toBe(1);
    expect(container.querySelectorAll("span.b").length).toBe(1);
  });

  it("falls back to escaped text when hljs.highlight throws", () => {
    const hljs = { highlight: () => { throw new Error("boom"); } } as unknown as Hljs;
    const html = buildLineHtml(hljs, "typescript", "const x = 1;", [], MARK_CLASS);
    expect(html).toBe("const x = 1;");
  });

  it("applies multiple ranges independently", () => {
    const html = buildLineHtml(null, undefined, "a1b2c3", [[1, 2], [5, 6]], MARK_CLASS);
    const container = document.createElement("div");
    container.innerHTML = html;
    const marks = container.querySelectorAll("mark");
    expect(marks.length).toBe(2);
    expect(marks[0]).toHaveTextContent("1");
    expect(marks[1]).toHaveTextContent("3");
    expect(container.textContent).toBe("a1b2c3");
  });

  it("returns the highlighted html unchanged when there are no ranges", () => {
    const hljs = fakeHljs((code) => `<em>${code}</em>`);
    const html = buildLineHtml(hljs, "typescript", "hello", [], MARK_CLASS);
    expect(html).toBe("<em>hello</em>");
  });
});

describe("buildLineHtml (no document)", () => {
  it("skips DOM work entirely when ranges are empty, even without hljs", () => {
    const spy = vi.spyOn(document, "createElement");
    buildLineHtml(null, undefined, "no ranges here", [], MARK_CLASS);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
