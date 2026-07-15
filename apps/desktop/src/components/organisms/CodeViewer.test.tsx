import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn() }));
vi.mock("@/lib/highlight", () => ({ getHljs: mockGetHljs }));

const { mockMarkedParse } = vi.hoisted(() => ({ mockMarkedParse: vi.fn() }));
// use() is a no-op here: markdown.ts's side-effect imports (highlight.ts,
// wikilinks.ts) register marked extensions eagerly at module load, but this
// file mocks marked.parse itself, so those extensions are never exercised.
vi.mock("marked", () => ({ marked: { parse: mockMarkedParse, use: vi.fn() } }));

import { CodeViewer } from "./CodeViewer";

const fakeHljs = {
  highlight: (code: string) => ({ value: code }),
  highlightAuto: (code: string) => ({ value: code }),
};

const DEFAULT_PROPS = {
  filename: "foo.ts",
  path: "/workspace/foo.ts",
  onClose: vi.fn(),
};

beforeEach(() => {
  mockInvoke.mockReset();
  mockGetHljs.mockReset().mockResolvedValue(fakeHljs);
  mockMarkedParse.mockReset().mockReturnValue("<p>hello</p>");
  DEFAULT_PROPS.onClose.mockClear();
});

describe("CodeViewer", () => {
  it("shows a loading spinner before invoke resolves", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    render(<CodeViewer {...DEFAULT_PROPS} />);
    expect(document.querySelector("svg.animate-spin")).toBeInTheDocument();
  });

  it("displays the filename in the header", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" />);
    expect(screen.getByText("bar.ts")).toBeInTheDocument();
  });

  it("calls local_read_file when remoteHost is not provided", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} path="/home/user/foo.ts" />);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("local_read_file", { path: "/home/user/foo.ts" }));
  });

  it("calls remote_read_file when remoteHost is provided", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} path="/srv/app/foo.ts" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remote_read_file", {
        host: "dev.example.com",
        path: "/srv/app/foo.ts",
      }),
    );
  });

  it("renders code lines in a table after a non-markdown file loads", async () => {
    mockInvoke.mockResolvedValue("line one\nline two\nline three");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());
    expect(screen.getByText("line two")).toBeInTheDocument();
    expect(screen.getByText("line three")).toBeInTheDocument();
    expect(document.querySelector("table")).toBeInTheDocument();
  });

  it("renders line numbers alongside code lines", async () => {
    mockInvoke.mockResolvedValue("alpha\nbeta");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("alpha")).toBeInTheDocument());
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("renders markdown via dangerouslySetInnerHTML for .md files", async () => {
    mockInvoke.mockResolvedValue("# Hello");
    mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
    render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
    await waitFor(() => {
      const preview = document.querySelector(".md-preview");
      expect(preview).toBeInTheDocument();
      expect(preview?.innerHTML).toBe("<h1>Hello</h1>");
    });
    expect(document.querySelector("table")).not.toBeInTheDocument();
  });

  it("renders markdown for .mdx files", async () => {
    mockInvoke.mockResolvedValue("# MDX content");
    mockMarkedParse.mockReturnValue("<h1>MDX content</h1>");
    render(<CodeViewer {...DEFAULT_PROPS} filename="page.mdx" />);
    await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());
  });

  it("sanitizes hostile markdown output before rendering", async () => {
    mockInvoke.mockResolvedValue("malicious");
    mockMarkedParse.mockReturnValue(
      '<p>ok</p><img src=x onerror="alert(1)"><script>alert(1)</script>',
    );
    render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);

    // MarkdownHtml populates its container in its own effect, one commit after
    // the wrapping .md-preview div mounts — wait for the content itself, not
    // just the element, or this can read the div before it's populated.
    const preview = await waitFor(() => {
      const el = document.querySelector(".md-preview");
      expect(el?.textContent).toContain("ok");
      return el!;
    });

    expect(preview.querySelector("script")).toBeNull();
    expect(preview.querySelector("[onerror]")).toBeNull();
    expect(preview.innerHTML).not.toContain("onerror");
    expect(preview.innerHTML).not.toContain("<script");
  });

  it("forwards wikilink clicks to onWikilinkClick with the link's path", async () => {
    mockInvoke.mockResolvedValue("See [[designs/foo]]");
    mockMarkedParse.mockReturnValue(
      '<p>See <a href="#" class="wikilink" data-wikilink-path="designs/foo">designs/foo</a></p>',
    );
    const onWikilinkClick = vi.fn();
    render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" onWikilinkClick={onWikilinkClick} />);

    const link = await waitFor(() => {
      const el = document.querySelector<HTMLAnchorElement>("a.wikilink");
      expect(el).toBeInTheDocument();
      return el!;
    });
    await userEvent.click(link);

    expect(onWikilinkClick).toHaveBeenCalledWith("designs/foo");
  });

  it("shows the error message when invoke rejects with a string", async () => {
    mockInvoke.mockRejectedValue("permission denied");
    render(<CodeViewer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("permission denied")).toBeInTheDocument());
    expect(document.querySelector("svg.animate-spin")).not.toBeInTheDocument();
  });

  it("shows the error message when invoke rejects with an Error object", async () => {
    mockInvoke.mockRejectedValue(new Error("file not found"));
    render(<CodeViewer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("file not found")).toBeInTheDocument());
  });

  it("calls onClose when the close button is clicked", async () => {
    mockInvoke.mockResolvedValue("some content");
    render(<CodeViewer {...DEFAULT_PROPS} />);
    const closeBtn = screen.getByTitle("Close");
    await userEvent.click(closeBtn);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("hides the header row when hideHeader is true", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" hideHeader onClose={undefined} />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.queryByText("bar.ts")).not.toBeInTheDocument();
    expect(screen.queryByTitle("Close")).not.toBeInTheDocument();
  });

  it("shows the header row when hideHeader is omitted", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.getByText("bar.ts")).toBeInTheDocument();
    expect(screen.getByTitle("Close")).toBeInTheDocument();
  });

  it("hides the spinner and shows code after loading completes", async () => {
    mockInvoke.mockResolvedValue("const done = true;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="done.ts" />);
    await waitFor(() => expect(screen.getByText("const done = true;")).toBeInTheDocument());
    expect(document.querySelector("svg.animate-spin")).not.toBeInTheDocument();
  });

  it("resets state and re-fetches when path changes", async () => {
    mockInvoke.mockResolvedValue("first content");
    const { rerender } = render(<CodeViewer {...DEFAULT_PROPS} path="/a/first.ts" />);
    await waitFor(() => expect(screen.getByText("first content")).toBeInTheDocument());

    mockInvoke.mockResolvedValue("second content");
    rerender(<CodeViewer {...DEFAULT_PROPS} path="/a/second.ts" />);
    await waitFor(() => expect(screen.getByText("second content")).toBeInTheDocument());
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });
});
