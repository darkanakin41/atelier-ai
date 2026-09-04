import { describe, it, expect, vi } from "vitest";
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

  it("renders a mermaid fence as a pre.mermaid container with raw source", () => {
    const html = renderMarkdown("```mermaid\ngraph TD;\nA-->B;\n```");
    expect(html).toContain('<pre class="mermaid">');
    expect(html).toContain("graph TD;");
    expect(html).toContain("A--&gt;B;");
  });

  it("still highlights non-mermaid fences as before", () => {
    const html = renderMarkdown("```ts\nconst x = 1;\n```");
    expect(html).toContain("<pre><code");
    expect(html).not.toContain('class="mermaid"');
  });

  it("renders a [[wikilink]] and survives DOMPurify sanitization", () => {
    const html = renderMarkdown("See [[designs/cross-service-hmac-request-signing]] for details.");
    expect(html).toContain('class="wikilink"');
    expect(html).toContain('data-wikilink-path="designs/cross-service-hmac-request-signing"');
  });
});

describe("renderMarkdown import order independence", () => {
  const md = "```mermaid\ngraph TD;\n```\nSee [[designs/foo]] here.";

  it("renders identically whether highlight.ts or wikilinks.ts is imported first", async () => {
    vi.resetModules();
    const { renderMarkdown: renderWithDefaultOrder } = await import("./markdown");
    const defaultOrderHtml = renderWithDefaultOrder(md);

    vi.resetModules();
    await import("./wikilinks");
    await import("./highlight");
    const { renderMarkdown: renderWithReversedOrder } = await import("./markdown");
    const reversedOrderHtml = renderWithReversedOrder(md);

    expect(reversedOrderHtml).toBe(defaultOrderHtml);
    expect(defaultOrderHtml).toContain('<pre class="mermaid">');
    expect(defaultOrderHtml).toContain('class="wikilink"');
  });
});
