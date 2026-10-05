import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";

const { mockRun, mockInitialize } = vi.hoisted(() => ({
  mockRun: vi.fn().mockResolvedValue(undefined),
  mockInitialize: vi.fn(),
}));
vi.mock("mermaid", () => ({ default: { run: mockRun, initialize: mockInitialize } }));

import { MarkdownHtml } from "./MarkdownHtml";
import { useSettings } from "@/store/settings";

beforeEach(() => {
  mockRun.mockClear();
  mockInitialize.mockClear();
});

describe("MarkdownHtml", () => {
  it("renders the given html", () => {
    const { container } = render(<MarkdownHtml html="<p>hello</p>" />);
    expect(container.querySelector("p")?.textContent).toBe("hello");
  });

  it("applies the given className", () => {
    const { container } = render(<MarkdownHtml html="<p>x</p>" className="prose" />);
    expect(container.firstElementChild).toHaveClass("prose");
  });

  it("does not load mermaid when there are no mermaid blocks", async () => {
    render(<MarkdownHtml html="<pre><code>plain</code></pre>" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(mockRun).not.toHaveBeenCalled();
  });

  it("initializes and runs mermaid for pre.mermaid blocks", async () => {
    render(<MarkdownHtml html='<pre class="mermaid">graph TD; A--&gt;B;</pre>' />);
    await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(1));
    expect(mockInitialize).toHaveBeenCalledWith(expect.objectContaining({ theme: "dark" }));
    const nodes = mockRun.mock.calls[0][0].nodes;
    expect(nodes).toHaveLength(1);
    expect(nodes[0].className).toBe("mermaid");
  });

  it("re-initializes mermaid with its light theme under a light app theme", async () => {
    useSettings.setState({ terminalTheme: "atelier-light" });
    try {
      render(<MarkdownHtml html='<pre class="mermaid">graph TD; A--&gt;B;</pre>' />);
      await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(1));
      expect(mockInitialize).toHaveBeenCalledWith(expect.objectContaining({ theme: "default" }));
    } finally {
      useSettings.setState({ terminalTheme: "atelier-dark" });
    }
  });

  // mermaid.run() scopes its diagram-id generator to a single call, so two
  // calls in flight at once (e.g. two ChangelogEntry instances mounting
  // together) can generate colliding ids and corrupt each other's render.
  // Regression test for that: concurrent MarkdownHtml mounts must not let
  // a second mermaid.run() start before the first one's promise settles.
  it("serializes mermaid.run calls across concurrent mounts", async () => {
    const order: string[] = [];
    let resolveFirst!: () => void;
    mockRun.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = () => {
            order.push("first-done");
            resolve(undefined);
          };
        }),
    );
    mockRun.mockImplementationOnce(() => {
      order.push("second-start");
      return Promise.resolve(undefined);
    });

    render(
      <div>
        <MarkdownHtml html='<pre class="mermaid">A</pre>' />
        <MarkdownHtml html='<pre class="mermaid">B</pre>' />
      </div>,
    );

    await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(1));
    expect(order).not.toContain("second-start");

    resolveFirst();
    await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(2));
    expect(order).toEqual(["first-done", "second-start"]);
  });

  // Content is set imperatively (not via dangerouslySetInnerHTML) so React has
  // no JSX children to reconcile against. Regression test: an unrelated
  // re-render (same `html`, different className) must not reset the DOM back
  // to raw source after mermaid has replaced a pre.mermaid node with its SVG.
  it("keeps mermaid's rendered SVG across an unrelated re-render", async () => {
    mockRun.mockImplementationOnce(async ({ nodes }: { nodes: HTMLElement[] }) => {
      nodes[0].innerHTML = "<svg><title>diagram</title></svg>";
    });

    const html = '<pre class="mermaid">graph TD; A--&gt;B;</pre>';
    const { container, rerender } = render(<MarkdownHtml html={html} className="a" />);

    await waitFor(() => expect(container.querySelector("svg")).toBeInTheDocument());

    rerender(<MarkdownHtml html={html} className="b" />);

    expect(container.querySelector("svg")).toBeInTheDocument();
    expect(container.querySelector("pre.mermaid")?.textContent).not.toContain("graph TD");
    expect(mockRun).toHaveBeenCalledTimes(1);
  });

  describe("wikilinks", () => {
    const wikilinkHtml = '<a href="#" class="wikilink" data-wikilink-path="designs/foo">designs/foo</a>';

    it("calls onWikilinkClick with the link's path and prevents the default navigation", () => {
      const onWikilinkClick = vi.fn();
      const { container } = render(<MarkdownHtml html={wikilinkHtml} onWikilinkClick={onWikilinkClick} />);

      const link = container.querySelector<HTMLAnchorElement>("a.wikilink")!;
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(event);

      expect(onWikilinkClick).toHaveBeenCalledWith("designs/foo");
      expect(event.defaultPrevented).toBe(true);
    });

    it("does not call onWikilinkClick when the click is outside a wikilink", () => {
      const onWikilinkClick = vi.fn();
      const { container } = render(
        <MarkdownHtml html={`<p>text</p>${wikilinkHtml}`} onWikilinkClick={onWikilinkClick} />,
      );
      container.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      expect(onWikilinkClick).not.toHaveBeenCalled();
    });

    it("still prevents default navigation (but calls nothing) when onWikilinkClick is omitted", () => {
      const { container } = render(<MarkdownHtml html={wikilinkHtml} />);
      const link = container.querySelector<HTMLAnchorElement>("a.wikilink")!;
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    });
  });
});
