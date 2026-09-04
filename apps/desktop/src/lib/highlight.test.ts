import { describe, it, expect, vi } from "vitest";
import { Marked } from "marked";
import { getHljs, escapeHtml, highlightExtension } from "./highlight";

const marked = new Marked(highlightExtension);

describe("getHljs", () => {
  it("resolves to an hljs instance with a highlight function", async () => {
    const hljs = await getHljs();
    expect(typeof hljs.highlight).toBe("function");
  });

  it("returns the same instance on subsequent calls (singleton)", async () => {
    const a = await getHljs();
    const b = await getHljs();
    expect(a).toBe(b);
  });

  it("coalesces concurrent calls into a single in-flight promise", async () => {
    vi.resetModules();
    const mod = await import("./highlight");
    const p1 = mod.getHljs();
    const p2 = mod.getHljs();
    expect(p1).toBe(p2);
    await p1;
  });

  it.each([
    "typescript", "javascript", "rust", "python", "bash",
    "json", "yaml", "go", "css", "xml", "sql",
  ])("registers the %s language", async (lang) => {
    const hljs = await getHljs();
    expect(hljs.getLanguage(lang)).toBeDefined();
  });

  it("highlights typescript code", async () => {
    const hljs = await getHljs();
    const result = hljs.highlight("const x: number = 42;", { language: "typescript" });
    expect(result.value).toContain("42");
  });

  it("highlights json code", async () => {
    const hljs = await getHljs();
    const result = hljs.highlight('{"key":"value"}', { language: "json" });
    expect(result.value).toContain("key");
  });

  it("renders mermaid fences as a pre.mermaid container, bypassing hljs", async () => {
    await getHljs();
    const html = String(marked.parse("```mermaid\ngraph TD;\n```"));
    expect(html).toContain('<pre class="mermaid">');
    expect(html).toContain("graph TD;");
  });

  it("registers the marked code renderer before getHljs resolves", () => {
    const html = String(marked.parse("```mermaid\nA-->B;\n```"));
    expect(html).toContain('<pre class="mermaid">');
  });

  it("escapes an unregistered-language fence's HTML-significant characters, including quotes", async () => {
    await getHljs();
    const html = String(marked.parse('```unknownlang\n<tag attr="value">\n```'));
    expect(html).toContain("&lt;tag attr=&quot;value&quot;&gt;");
  });
});

describe("escapeHtml", () => {
  it("escapes &, <, >, and \" for safe use in both HTML text and attributes", () => {
    expect(escapeHtml(`<a href="x">&y</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;y&lt;/a&gt;");
  });

  it("leaves plain text unchanged", () => {
    expect(escapeHtml("hello world")).toBe("hello world");
  });
});
