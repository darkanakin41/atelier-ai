import { describe, it, expect } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("renders bold text and links", () => {
    const html = renderMarkdown("**hi** [x](https://e.com/p)");
    expect(html).toContain("<strong>hi</strong>");
    expect(html).toContain('href="https://e.com/p"');
  });

  it("opens links in a new tab", () => {
    const html = renderMarkdown("[x](https://e.com)");
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer"');
  });

  it("strips a script tag (no XSS from provider markdown)", () => {
    const html = renderMarkdown("hello <script>alert(1)</script>");
    expect(html).not.toContain("<script");
    expect(html).toContain("hello");
  });

  it("strips event-handler attributes", () => {
    const html = renderMarkdown("<img src=x onerror=alert(1)>");
    expect(html).not.toContain("onerror");
  });
});
