import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import { wikilinkExtension, resolveWikilinkPath } from "./wikilinks";

const marked = new Marked(wikilinkExtension);

describe("wikilink marked extension", () => {
  it("renders a bare wikilink as a clickable anchor with the path as both label and data attribute", () => {
    const html = String(marked.parse("See [[designs/cross-service-hmac-request-signing]] for details."));
    expect(html).toContain('class="wikilink"');
    expect(html).toContain('data-wikilink-path="designs/cross-service-hmac-request-signing"');
    expect(html).toContain(">designs/cross-service-hmac-request-signing<");
  });

  it("renders a piped wikilink using the alias as the label but the path in the data attribute", () => {
    const html = String(marked.parse("[[designs/cross-service-hmac-request-signing|the signing design]]"));
    expect(html).toContain('data-wikilink-path="designs/cross-service-hmac-request-signing"');
    expect(html).toContain(">the signing design<");
  });

  it("escapes HTML-significant characters in the path and label", () => {
    const html = String(marked.parse('[[a"b<c|d>e"f]]'));
    expect(html).toContain("&quot;");
    expect(html).toContain("&lt;");
    expect(html).toContain("&gt;");
    expect(html).not.toContain('"><');
  });

  it("does not treat a normal markdown link as a wikilink", () => {
    const html = String(marked.parse("[a link](https://example.com)"));
    expect(html).not.toContain("wikilink");
    expect(html).toContain('href="https://example.com"');
  });

  it("does not treat [[...]] inside a fenced code block as a wikilink", () => {
    const html = String(marked.parse("```\narray[[0]] access\n```"));
    expect(html).not.toContain("wikilink");
    expect(html).toContain("array[[0]] access");
  });
});

describe("resolveWikilinkPath", () => {
  it("appends .md when the target has no extension", () => {
    expect(resolveWikilinkPath("/repo", "designs/cross-service-hmac-request-signing")).toEqual({
      name: "cross-service-hmac-request-signing.md",
      path: "/repo/designs/cross-service-hmac-request-signing.md",
    });
  });

  it("keeps an existing extension as-is", () => {
    expect(resolveWikilinkPath("/repo", "designs/notes.txt")).toEqual({
      name: "notes.txt",
      path: "/repo/designs/notes.txt",
    });
  });

  it("strips a leading slash so the path stays relative to the workspace folder", () => {
    expect(resolveWikilinkPath("/repo", "/designs/foo")).toEqual({
      name: "foo.md",
      path: "/repo/designs/foo.md",
    });
  });

  it("trims surrounding whitespace", () => {
    expect(resolveWikilinkPath("/repo", "  designs/foo  ")).toEqual({
      name: "foo.md",
      path: "/repo/designs/foo.md",
    });
  });

  it("resolves a single-segment path with no directory", () => {
    expect(resolveWikilinkPath("/repo", "README")).toEqual({
      name: "README.md",
      path: "/repo/README.md",
    });
  });

  it("treats a trailing slash as the folder's own directory", () => {
    expect(resolveWikilinkPath("/repo", "designs/foo/")).toEqual({
      name: "foo.md",
      path: "/repo/designs/foo.md",
    });
  });

  // Documents current (imperfect) behavior: a dotted segment that isn't a real
  // extension is still treated as one, so no .md gets appended. Low real-world
  // impact for Obsidian-style note names, but pinned so a future change to the
  // extension heuristic doesn't silently alter this.
  it("treats a dotted non-extension segment as if it were an extension", () => {
    expect(resolveWikilinkPath("/repo", "designs/v1.2")).toEqual({
      name: "v1.2",
      path: "/repo/designs/v1.2",
    });
  });

  it.each([
    ["empty path", ""],
    ["whitespace-only path", "   "],
    ["a bare parent-dir segment", ".."],
    ["a leading parent-dir segment", "../secret"],
    ["a parent-dir segment mid-path", "designs/../../secret"],
    ["a trailing parent-dir segment", "designs/.."],
    ["multiple embedded slashes", "designs//foo"],
    ["a Windows drive-absolute path", "C:/Windows/System32"],
    ["a backslash path", "designs\\foo"],
  ])("returns null for %s (%j) so it can't escape the workspace root", (_label, input) => {
    expect(resolveWikilinkPath("/repo", input)).toBeNull();
  });
});
