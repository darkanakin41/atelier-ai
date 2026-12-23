import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { userEvent } from "@testing-library/user-event";

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

const { fileChangedListener } = vi.hoisted(() => ({
  fileChangedListener: { current: null as ((event: { payload: { id: string } }) => void) | null },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((event: string, cb: (event: { payload: { id: string } }) => void) => {
    if (event === "file-changed") fileChangedListener.current = cb;
    return Promise.resolve(() => {});
  }),
}));

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn() }));
vi.mock("@/lib/highlight", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/highlight")>();
  return { ...actual, getHljs: mockGetHljs, highlightExtension: {} };
});

const { mockMarkedParse } = vi.hoisted(() => ({ mockMarkedParse: vi.fn() }));
// markdown.ts builds its own Marked instance from highlight.ts's and
// wikilinks.ts's exported extensions; this file mocks that instance's
// parse() directly, so those extensions are never exercised.
vi.mock("marked", () => ({
  Marked: class {
    parse = mockMarkedParse;
  },
}));

const { mockWriteText } = vi.hoisted(() => ({ mockWriteText: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));

// jsdom has no real Worker, and CodeViewer's live search runs off the main
// thread with a hard timeout (#412) — a synchronous fake that runs the real
// findMatches and responds immediately keeps every existing search test's
// behavior identical, just via the worker-shaped API instead of direct calls.
const { MockCodeSearchWorker } = vi.hoisted(() => {
  class MockCodeSearchWorker {
    static instances: MockCodeSearchWorker[] = [];
    private listeners: Record<string, ((e: MessageEvent) => void)[]> = {};
    constructor() {
      MockCodeSearchWorker.instances.push(this);
      Promise.resolve().then(() => {
        for (const cb of this.listeners["message"] ?? []) cb({ data: { type: "ready" } } as MessageEvent);
      });
    }
    addEventListener(type: string, cb: (e: MessageEvent) => void) {
      (this.listeners[type] ??= []).push(cb);
    }
    removeEventListener(type: string, cb: (e: MessageEvent) => void) {
      this.listeners[type] = (this.listeners[type] ?? []).filter((l) => l !== cb);
    }
    postMessage(data: { content: string; query: string; options: { caseSensitive?: boolean; regex?: boolean } }) {
      Promise.resolve().then(() => {
        const matches = findMatches(data.content.split("\n"), data.query, data.options);
        for (const cb of this.listeners["message"] ?? []) cb({ data: { type: "result", matches } } as MessageEvent);
      });
    }
    // Lets a test force a search to a `failed` status deterministically
    // (bypassing the hook's real timers) by simulating a worker `error`.
    emitError() {
      for (const cb of this.listeners["error"] ?? []) cb({ data: undefined } as MessageEvent);
    }
    terminate() {}
  }
  return { MockCodeSearchWorker };
});
vi.mock("@/lib/codeSearchWorkerFactory", () => ({
  createCodeSearchWorker: () => new MockCodeSearchWorker(),
}));

import { CodeViewer } from "./CodeViewer";
import { focusActivePane } from "@/lib/paneFocusRegistry";
import { findMatches } from "@/lib/codeSearch";

const fakeHljs = {
  highlight: vi.fn((code: string) => ({ value: code })),
  highlightAuto: vi.fn((code: string) => ({ value: code })),
};

const DEFAULT_PROPS = {
  filename: "foo.ts",
  path: "/workspace/foo.ts",
  onClose: vi.fn(),
};

// The file-watch effect defers its start_file_watch call by one microtask
// (see the effect's comment) to survive a React StrictMode phantom mount —
// a single `await Promise.resolve()` isn't always enough to observe it land.
async function flushMicrotasks() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

beforeEach(() => {
  mockInvoke.mockReset();
  mockGetHljs.mockReset().mockResolvedValue(fakeHljs);
  mockMarkedParse.mockReset().mockReturnValue("<p>hello</p>");
  mockWriteText.mockReset().mockResolvedValue(undefined);
  DEFAULT_PROPS.onClose.mockClear();
  MockCodeSearchWorker.instances = [];
  fileChangedListener.current = null;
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

  it("opens an unknown extension as escaped plain text, without language detection", async () => {
    fakeHljs.highlight.mockClear();
    fakeHljs.highlightAuto.mockClear();
    const line = `<img src=x onerror="alert(1)"> & done`;
    mockInvoke.mockResolvedValue(line);
    const { container } = render(<CodeViewer {...DEFAULT_PROPS} filename="server.log" path="/workspace/server.log" />);
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(fakeHljs.highlight).not.toHaveBeenCalled();
    expect(fakeHljs.highlightAuto).not.toHaveBeenCalled();
  });

  it("still highlights a known extension", async () => {
    fakeHljs.highlight.mockReturnValueOnce({ value: '<span class="hljs-keyword">const</span> x' });
    mockInvoke.mockResolvedValue("const x");
    render(<CodeViewer {...DEFAULT_PROPS} />);
    expect(await screen.findByText("const")).toHaveClass("hljs-keyword");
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

  it("renders code lines after a non-markdown file loads", async () => {
    mockInvoke.mockResolvedValue("line one\nline two\nline three");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());
    expect(screen.getByText("line two")).toBeInTheDocument();
    expect(screen.getByText("line three")).toBeInTheDocument();
    expect(document.querySelector("table")).not.toBeInTheDocument();
  });

  it("renders line numbers alongside code lines", async () => {
    mockInvoke.mockResolvedValue("alpha\nbeta");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("alpha")).toBeInTheDocument());
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("lets a virtualized row grow past the pane's width so long lines stay horizontally scrollable", async () => {
    const longLine = "x".repeat(500);
    mockInvoke.mockResolvedValue(longLine);
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    const row = await waitFor(() => screen.getByText(longLine).closest("div")!);
    // Absolutely-positioned rows default to their content's width (max-content)
    // rather than clipping to 100% — a hard width:100% would cut off anything
    // wider than the pane and the scroll container would never see the overflow.
    expect(row.style.width).toBe("max-content");
    expect(row.style.minWidth).toBe("100%");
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

  describe("markdown raw/rendered toggle", () => {
    it("shows Rendered and Raw toggle buttons for a markdown file, defaulting to Rendered", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

      const renderedBtn = screen.getByRole("button", { name: "Rendered view" });
      const rawBtn = screen.getByRole("button", { name: "Raw view" });
      expect(renderedBtn).toHaveAttribute("aria-pressed", "true");
      expect(rawBtn).toHaveAttribute("aria-pressed", "false");
    });

    it("does not show the toggle buttons for a non-markdown file", async () => {
      mockInvoke.mockResolvedValue("const x = 1;");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
      expect(screen.queryByRole("button", { name: "Rendered view" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Raw view" })).not.toBeInTheDocument();
    });

    it("switches to raw source lines when Raw is clicked", async () => {
      mockInvoke.mockResolvedValue("# Hello\nsome text");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Raw view" }));

      expect(document.querySelector(".md-preview")).not.toBeInTheDocument();
      expect(screen.getByText("# Hello")).toBeInTheDocument();
      expect(screen.getByText("some text")).toBeInTheDocument();
    });

    it("switches back to the rendered view when Rendered is clicked", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Raw view" }));
      expect(document.querySelector(".md-preview")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Rendered view" }));
      expect(document.querySelector(".md-preview")).toBeInTheDocument();
    });

    it("resets back to Rendered when the file changes", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      const { rerender } = render(<CodeViewer {...DEFAULT_PROPS} path="/a/first.md" filename="first.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());
      await userEvent.click(screen.getByRole("button", { name: "Raw view" }));
      expect(document.querySelector(".md-preview")).not.toBeInTheDocument();

      mockInvoke.mockResolvedValue("# Second");
      mockMarkedParse.mockReturnValue("<h1>Second</h1>");
      rerender(<CodeViewer {...DEFAULT_PROPS} path="/a/second.md" filename="second.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());
    });

    it("switches a markdown file to the raw view when search is opened, so matches highlight precisely", async () => {
      mockInvoke.mockResolvedValue("foo\nbar\nfoobar");
      mockMarkedParse.mockReturnValue("<p>foo bar foobar</p>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Search in file" }));

      expect(document.querySelector(".md-preview")).not.toBeInTheDocument();
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");

      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
      const fooRow = screen.getAllByText("foo")[0].closest("div")!;
      expect(fooRow.className).toContain("bg-[var(--primary)]/25");
    });

    it("focuses the rendered pane (not the unmounted raw pane) after closing search from the rendered view", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Search in file" }));
      await userEvent.click(screen.getByRole("button", { name: "Rendered view" }));
      expect(document.querySelector(".md-preview")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Close search" }));

      const preview = document.querySelector(".md-preview")!.parentElement!;
      expect(preview).toHaveFocus();

      await userEvent.keyboard("{Control>}f{/Control}");
      expect(screen.getByLabelText("Find in file")).toBeInTheDocument();
    });

    it("focuses the raw/code pane after closing search from the raw view", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Search in file" }));
      expect(document.querySelector(".md-preview")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Close search" }));

      expect(screen.getByText("# Hello").closest(".overflow-auto")).toHaveFocus();

      await userEvent.keyboard("{Control>}f{/Control}");
      expect(screen.getByLabelText("Find in file")).toBeInTheDocument();
    });

    it("scrolls the rendered pane proportionally to the current match when switched back to Rendered mid-search", async () => {
      const scrollHeightSpy = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
      const clientHeightSpy = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
      try {
        mockInvoke.mockResolvedValue(
          Array.from({ length: 10 }, (_, i) => (i === 8 ? "target" : `line ${i}`)).join("\n"),
        );
        mockMarkedParse.mockReturnValue("<p>rendered content</p>");
        render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
        await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

        await userEvent.click(screen.getByRole("button", { name: "Search in file" }));
        await userEvent.type(screen.getByLabelText("Find in file"), "target");
        await waitFor(() => expect(screen.getByText("1/1")).toBeInTheDocument());

        await userEvent.click(screen.getByRole("button", { name: "Rendered view" }));

        const scrollPane = await waitFor(() => document.querySelector(".md-preview")!.parentElement as HTMLDivElement);
        // Match is at line index 8 of 10 lines (0-indexed, last index 9) -> ratio 8/9.
        expect(scrollPane.scrollTop).toBeCloseTo((8 / 9) * (900 - 100));
      } finally {
        scrollHeightSpy.mockRestore();
        clientHeightSpy.mockRestore();
      }
    });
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

  it("shows a distinct binary-file message when a non-image file rejects with a parse_error", async () => {
    mockInvoke.mockRejectedValue({ code: "parse_error", message: "not a valid UTF-8 text file" });
    render(<CodeViewer {...DEFAULT_PROPS} filename="archive.zip" />);
    await waitFor(() => expect(screen.getByText("Binary file — preview not available")).toBeInTheDocument());
    expect(screen.queryByText("not a valid UTF-8 text file")).not.toBeInTheDocument();
    expect(document.querySelector("svg.animate-spin")).not.toBeInTheDocument();
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "local_read_file")).toHaveLength(1);
  });

  it("calls local_read_file_binary directly for a recognized image extension, skipping the text read", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file_binary") return Promise.resolve("aGVsbG8=");
      return Promise.reject(new Error(`unexpected command ${cmd}`));
    });
    render(<CodeViewer {...DEFAULT_PROPS} filename="photo.png" path="/workspace/photo.png" />);
    const img = await waitFor(() => screen.getByRole("img"));
    expect(img).toHaveAttribute("src", "data:image/png;base64,aGVsbG8=");
    expect(img).toHaveAttribute("alt", "photo.png");
    expect(mockInvoke).not.toHaveBeenCalledWith("local_read_file", expect.anything());
    expect(screen.queryByText("Binary file — preview not available")).not.toBeInTheDocument();
  });

  it("calls remote_read_file_binary with the host when an image preview is fetched remotely", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "remote_read_file_binary") return Promise.resolve("YWJj");
      return Promise.reject(new Error(`unexpected command ${cmd}`));
    });
    render(
      <CodeViewer {...DEFAULT_PROPS} filename="pic.jpg" path="/srv/app/pic.jpg" remoteHost="dev.example.com" />,
    );
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remote_read_file_binary", {
        host: "dev.example.com",
        path: "/srv/app/pic.jpg",
      }),
    );
    const img = await waitFor(() => screen.getByRole("img"));
    expect(img).toHaveAttribute("src", "data:image/jpeg;base64,YWJj");
  });

  it("shows the real error, not the binary-file message, when fetching image bytes fails", async () => {
    mockInvoke.mockRejectedValue({ code: "io_error", message: "File too large (over 8192 KB)" });
    render(<CodeViewer {...DEFAULT_PROPS} filename="huge.png" />);
    await waitFor(() => expect(screen.getByText("File too large (over 8192 KB)")).toBeInTheDocument());
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByText("Binary file — preview not available")).not.toBeInTheDocument();
  });

  it("shows the plain error text for a non-binary error like file too large", async () => {
    mockInvoke.mockRejectedValue({ code: "io_error", message: "File too large (600 KB)" });
    render(<CodeViewer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("File too large (600 KB)")).toBeInTheDocument());
    expect(screen.queryByText("Binary file — preview not available")).not.toBeInTheDocument();
  });

  it("calls onClose when the close button is clicked", async () => {
    mockInvoke.mockResolvedValue("some content");
    render(<CodeViewer {...DEFAULT_PROPS} />);
    const closeBtn = screen.getByRole("button", { name: "Close" });
    await userEvent.click(closeBtn);
    expect(DEFAULT_PROPS.onClose).toHaveBeenCalledTimes(1);
  });

  it("hides only the filename label when hideHeader is true, keeping search, copy and close", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" hideHeader />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.queryByText("bar.ts")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search in file" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
  });

  it("shows the header row when hideHeader is omitted", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="bar.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.getByText("bar.ts")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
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
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "local_read_file")).toHaveLength(2);
  });

  it("copies the raw file content to the clipboard when the copy button is clicked", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    const copyBtn = await waitFor(() => screen.getByRole("button", { name: "Copy" }));
    await userEvent.click(copyBtn);
    expect(mockWriteText).toHaveBeenCalledWith("const x = 1;");
  });

  it("copies the raw source, not the highlighted markup", async () => {
    mockInvoke.mockResolvedValue("<script>alert(1)</script>");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    const copyBtn = await waitFor(() => screen.getByRole("button", { name: "Copy" }));
    await userEvent.click(copyBtn);
    expect(mockWriteText).toHaveBeenCalledWith("<script>alert(1)</script>");
  });

  it("does not show the copy button while loading", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    render(<CodeViewer {...DEFAULT_PROPS} />);
    expect(screen.queryByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  });

  it("does not show the copy button on error", async () => {
    mockInvoke.mockRejectedValue("permission denied");
    render(<CodeViewer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("permission denied")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  });

  it("does not show the copy button for a binary file", async () => {
    mockInvoke.mockRejectedValue({ code: "parse_error", message: "not a valid UTF-8 text file" });
    render(<CodeViewer {...DEFAULT_PROPS} filename="archive.zip" />);
    await waitFor(() => expect(screen.getByText("Binary file — preview not available")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  });

  it("does not show the copy button while an image preview is loading or loaded", async () => {
    mockInvoke.mockResolvedValue("aGVsbG8=");
    render(<CodeViewer {...DEFAULT_PROPS} filename="photo.png" />);
    await waitFor(() => expect(screen.getByRole("img")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  });

  it("swaps the copy icon to a checkmark after copying, then reverts after the confirmation window", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    const { container } = render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    const copyBtn = await waitFor(() => screen.getByRole("button", { name: "Copy" }));
    expect(container.querySelector(".lucide-copy")).toBeInTheDocument();

    await userEvent.click(copyBtn);
    await waitFor(() => expect(container.querySelector(".lucide-check")).toBeInTheDocument());

    await waitFor(() => expect(container.querySelector(".lucide-copy")).toBeInTheDocument(), { timeout: 3000 });
    expect(container.querySelector(".lucide-check")).not.toBeInTheDocument();
  });

  it("shows the copy button for a markdown file and copies its raw source, not the rendered HTML", async () => {
    mockInvoke.mockResolvedValue("# Hello\n\nSome *text*.");
    mockMarkedParse.mockReturnValue("<h1>Hello</h1><p>Some <em>text</em>.</p>");
    render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
    const copyBtn = await waitFor(() => screen.getByRole("button", { name: "Copy" }));
    await userEvent.click(copyBtn);
    expect(mockWriteText).toHaveBeenCalledWith("# Hello\n\nSome *text*.");
  });

  it("copies the full raw content of a long, virtualized file", async () => {
    const manyLines = Array.from({ length: 200 }, (_, i) => `line ${i}`).join("\n");
    mockInvoke.mockResolvedValue(manyLines);
    render(<CodeViewer {...DEFAULT_PROPS} filename="big.ts" />);
    const copyBtn = await waitFor(() => screen.getByRole("button", { name: "Copy" }));
    await userEvent.click(copyBtn);
    expect(mockWriteText).toHaveBeenCalledWith(manyLines);
  });

  describe("search", () => {
    it("shows the Find in file button for a loaded code file, but not while loading", async () => {
      mockInvoke.mockReturnValue(new Promise(() => {}));
      render(<CodeViewer {...DEFAULT_PROPS} />);
      expect(screen.queryByRole("button", { name: "Search in file" })).not.toBeInTheDocument();
    });

    it("shows the Find in file button for a markdown file", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());
      expect(screen.getByRole("button", { name: "Search in file" })).toBeInTheDocument();
    });

    it("opens the search bar when the Find in file button is clicked", async () => {
      mockInvoke.mockResolvedValue("const x = 1;");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      const findBtn = await waitFor(() => screen.getByRole("button", { name: "Search in file" }));
      await userEvent.click(findBtn);
      expect(screen.getByLabelText("Find in file")).toBeInTheDocument();
    });

    it("opens the search bar with Ctrl+F once the markdown pane has focus", async () => {
      mockInvoke.mockResolvedValue("# Hello");
      mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
      render(<CodeViewer {...DEFAULT_PROPS} filename="README.md" />);
      const preview = await waitFor(() => {
        const el = document.querySelector<HTMLDivElement>(".md-preview")?.parentElement;
        expect(el).toBeInTheDocument();
        return el!;
      });
      preview.focus();
      await userEvent.keyboard("{Control>}f{/Control}");

      expect(screen.getByLabelText("Find in file")).toBeInTheDocument();
    });

    it("opens the search bar with Ctrl+F once the code pane has focus", async () => {
      mockInvoke.mockResolvedValue("const x = 1;");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());

      const codePane = screen.getByText("const x = 1;").closest(".overflow-auto") as HTMLElement;
      codePane.focus();
      await userEvent.keyboard("{Control>}f{/Control}");

      expect(screen.getByLabelText("Find in file")).toBeInTheDocument();
    });

    it("filters and highlights matching lines, and reports the match count", async () => {
      mockInvoke.mockResolvedValue("foo\nbar\nfoobar");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");

      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
      // Marking the matched substring splits each row's text across a <mark>
      // and plain text nodes, so testing-library's text matcher can no longer
      // reliably find a row by its full line content — locate rows by their
      // (always-unmarked) line number instead.
      const fooRow = screen.getByText("1", { selector: "span.w-8" }).closest("div")!;
      const barRow = screen.getByText("2", { selector: "span.w-8" }).closest("div")!;
      const foobarRow = screen.getByText("3", { selector: "span.w-8" }).closest("div")!;
      // Current match gets the stronger highlight; other matches get the
      // weaker one; non-matching rows get neither.
      expect(fooRow.className).toContain("bg-[var(--primary)]/25");
      expect(fooRow.className).not.toContain("bg-[var(--primary)]/10");
      expect(foobarRow.className).toContain("bg-[var(--primary)]/10");
      expect(foobarRow.className).not.toContain("bg-[var(--primary)]/25");
      expect(barRow.className).not.toContain("bg-[var(--primary)]");
    });

    it("clears the match count and row highlights when the query no longer matches anything", async () => {
      mockInvoke.mockResolvedValue("foo\nbar\nfoobar");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      const input = screen.getByLabelText("Find in file");
      await userEvent.type(input, "foo");
      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());

      await userEvent.type(input, "xyz");
      await waitFor(() => expect(screen.getByText("0/0")).toBeInTheDocument());
      expect(screen.getByText("foo").closest("div")!.className).not.toContain("bg-[var(--primary)]");
      expect(screen.getByText("foobar").closest("div")!.className).not.toContain("bg-[var(--primary)]");
    });

    it("cycles through matches with the next/previous buttons", async () => {
      mockInvoke.mockResolvedValue("foo\nbar\nfoobar");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");
      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Next match" }));
      expect(screen.getByText("2/2")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Next match" }));
      expect(screen.getByText("1/2")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Previous match" }));
      expect(screen.getByText("2/2")).toBeInTheDocument();
    });

    it("closes the search bar and clears the query when closed", async () => {
      mockInvoke.mockResolvedValue("foo\nbar");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");
      await userEvent.click(screen.getByRole("button", { name: "Close search" }));

      expect(screen.queryByLabelText("Find in file")).not.toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Search in file" }));
      expect(screen.getByLabelText("Find in file")).toHaveValue("");
    });

    it("resets the search when the file changes", async () => {
      mockInvoke.mockResolvedValue("foo\nbar");
      const { rerender } = render(<CodeViewer {...DEFAULT_PROPS} path="/a/first.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");
      expect(screen.getByLabelText("Find in file")).toBeInTheDocument();

      mockInvoke.mockResolvedValue("baz");
      rerender(<CodeViewer {...DEFAULT_PROPS} path="/a/second.ts" />);
      await waitFor(() => expect(screen.getByText("baz")).toBeInTheDocument());
      expect(screen.queryByLabelText("Find in file")).not.toBeInTheDocument();
    });

    it("marks the matched substring within the line rather than just tinting the whole line", async () => {
      mockInvoke.mockResolvedValue("a foobar b");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "bar");

      const mark = await waitFor(() => {
        const el = document.querySelector("mark");
        expect(el).toBeInTheDocument();
        return el!;
      });
      expect(mark).toHaveTextContent("bar");
      expect(mark.parentElement).toHaveTextContent("a foobar b");
    });

    it("marks every occurrence of the query within a single line", async () => {
      mockInvoke.mockResolvedValue("foo foo");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");

      await waitFor(() => expect(document.querySelectorAll("mark")).toHaveLength(2));
    });

    it("counts and navigates each occurrence within a single line separately, not just each matching line", async () => {
      mockInvoke.mockResolvedValue("foo foo");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");

      // Two occurrences on one line -> 2 total matches, not 1.
      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
      const marksBefore = document.querySelectorAll("mark");
      expect(marksBefore[0].className).toContain("bg-[var(--primary)]/60");
      expect(marksBefore[1].className).toContain("bg-[var(--primary)]/30");

      await userEvent.click(screen.getByRole("button", { name: "Next match" }));
      expect(screen.getByText("2/2")).toBeInTheDocument();
      const marksAfter = document.querySelectorAll("mark");
      expect(marksAfter[0].className).toContain("bg-[var(--primary)]/30");
      expect(marksAfter[1].className).toContain("bg-[var(--primary)]/60");
    });

    it("narrows matches when the case-sensitive toggle is enabled", async () => {
      mockInvoke.mockResolvedValue("Foo\nfoo");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");
      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Match case" }));
      expect(screen.getByText("1/1")).toBeInTheDocument();
    });

    it("resets matchIndex back to the first match when a toggle is flipped mid-navigation", async () => {
      mockInvoke.mockResolvedValue("foo foo");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "foo");
      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());

      await userEvent.click(screen.getByRole("button", { name: "Next match" }));
      expect(screen.getByText("2/2")).toBeInTheDocument();

      // Flipping a toggle changes the match set under the current index, so
      // the index must snap back to the first match rather than staying
      // stale (or worse, out of range once the set shrinks).
      await userEvent.click(screen.getByRole("button", { name: "Match case" }));
      expect(screen.getByText("1/2")).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: "Next match" }));
      expect(screen.getByText("2/2")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Use regular expression" }));
      expect(screen.getByText("1/2")).toBeInTheDocument();
    });

    it("interprets the query as a regular expression when the regex toggle is enabled", async () => {
      mockInvoke.mockResolvedValue("a1b\na2b\nacb");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.click(screen.getByRole("button", { name: "Use regular expression" }));
      await userEvent.type(screen.getByLabelText("Find in file"), "a\\db");

      await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
    });

    it("treats the query as a literal string when the regex toggle is disabled", async () => {
      mockInvoke.mockResolvedValue("a.b\nacb");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.type(screen.getByLabelText("Find in file"), "a.b");

      await waitFor(() => expect(screen.getByText("1/1")).toBeInTheDocument());
    });

    it("shows a failed-search message for a resolved query, but suppresses it once a newer query supersedes it", async () => {
      mockInvoke.mockResolvedValue("foo\nbar\nfoobar");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      const input = screen.getByLabelText("Find in file");
      await userEvent.type(input, "xyz");

      await waitFor(() => expect(MockCodeSearchWorker.instances).toHaveLength(1));
      act(() => {
        MockCodeSearchWorker.instances[0].emitError();
      });
      await waitFor(() => expect(screen.getByText("search failed")).toBeInTheDocument());

      // Typing further supersedes the failed query before its own search
      // resolves — the stale "search failed" verdict describes "xyz", not
      // the live "xyzw", and must not keep rendering against it.
      await userEvent.type(input, "w");
      expect(screen.queryByText("search failed")).not.toBeInTheDocument();
      expect(screen.getByText("0/0")).toBeInTheDocument();
    });

    it("degrades to no matches, without crashing, when the regex toggle is on and the pattern is invalid", async () => {
      mockInvoke.mockResolvedValue("foo bar");
      render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
      await userEvent.click(await waitFor(() => screen.getByRole("button", { name: "Search in file" })));
      await userEvent.click(screen.getByRole("button", { name: "Use regular expression" }));
      await userEvent.type(screen.getByLabelText("Find in file"), "(");

      await waitFor(() => expect(screen.getByText("0/0")).toBeInTheDocument());
      expect(document.querySelectorAll("mark")).toHaveLength(0);
    });
  });
});

describe("CodeViewer blame gutter", () => {
  it("does not show the blame toggle when no folder is given", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Toggle blame gutter" })).not.toBeInTheDocument();
  });

  it("shows the blame toggle once a folder is given, off by default", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" folder="/workspace" />);
    const toggle = await waitFor(() => screen.getByRole("button", { name: "Toggle blame gutter" }));
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(mockInvoke).not.toHaveBeenCalledWith("read_git_blame", expect.anything());
  });

  it("fetches and renders per-line blame annotations when toggled on", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve("line one\nline two");
      if (cmd === "read_git_blame") {
        return Promise.resolve([
          { line: 1, commitHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", author: "Alice", date: "2024-03-05T00:00:00+00:00" },
          { line: 2, commitHash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", author: "Bob", date: "2024-03-06T00:00:00+00:00" },
        ]);
      }
      return Promise.resolve(undefined);
    });
    render(<CodeViewer {...DEFAULT_PROPS} path="/workspace/foo.ts" filename="foo.ts" folder="/workspace" />);
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Toggle blame gutter" }));

    expect(mockInvoke).toHaveBeenCalledWith("read_git_blame", { folder: "/workspace", path: "foo.ts" });
    await waitFor(() => expect(screen.getByText("2024-03-05 Alice")).toBeInTheDocument());
    expect(screen.getByText("2024-03-06 Bob")).toBeInTheDocument();
  });

  it("calls the remote blame command when remoteHost is set", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "remote_read_file") return Promise.resolve("line one");
      if (cmd === "read_remote_git_blame") return Promise.resolve([]);
      return Promise.resolve(undefined);
    });
    render(
      <CodeViewer
        {...DEFAULT_PROPS}
        path="/srv/app/foo.ts"
        filename="foo.ts"
        folder="/srv/app"
        remoteHost="dev.example.com"
      />,
    );
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Toggle blame gutter" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_blame", {
        folder: "/srv/app",
        path: "foo.ts",
        host: "dev.example.com",
      }),
    );
  });

  it("shows an error message instead of the gutter when blame fails (e.g. file too large)", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve("line one");
      if (cmd === "read_git_blame") return Promise.reject({ code: "git_error", message: "file too large for blame" });
      return Promise.resolve(undefined);
    });
    render(<CodeViewer {...DEFAULT_PROPS} path="/workspace/foo.ts" filename="foo.ts" folder="/workspace" />);
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Toggle blame gutter" }));

    await waitFor(() => expect(screen.getByText(/Blame unavailable/)).toBeInTheDocument());
  });

  it("shows an error with a retry when a blamed commit's diff can't be read", async () => {
    let diffCalls = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve("line one");
      if (cmd === "read_git_blame") {
        return Promise.resolve([{ line: 1, commitHash: "a".repeat(40), author: "Alice", date: "2024-03-05T00:00:00+00:00" }]);
      }
      if (cmd === "read_git_commit_diff") return ++diffCalls === 1 ? Promise.reject(new Error("object lost")) : Promise.resolve([]);
      return Promise.resolve(undefined);
    });
    render(<CodeViewer {...DEFAULT_PROPS} path="/workspace/foo.ts" filename="foo.ts" folder="/workspace" />);
    await userEvent.click(await screen.findByRole("button", { name: "Toggle blame gutter" }));
    await userEvent.click(await screen.findByText("2024-03-05 Alice"));

    expect(await screen.findByText("Couldn't load diff — object lost")).toBeInTheDocument();
    expect(screen.queryByText("No changes in this commit.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No changes in this commit.")).toBeInTheDocument();
  });

  it("opens the commit's diff via the existing diff view when a blame annotation is clicked", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve("line one");
      if (cmd === "read_git_blame") {
        return Promise.resolve([
          { line: 1, commitHash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", author: "Alice", date: "2024-03-05T00:00:00+00:00" },
        ]);
      }
      if (cmd === "read_git_commit_diff") {
        return Promise.resolve([
          { path: "foo.ts", status: "M", staged: false, hunks: [] },
        ]);
      }
      return Promise.resolve(undefined);
    });
    render(<CodeViewer {...DEFAULT_PROPS} path="/workspace/foo.ts" filename="foo.ts" folder="/workspace" />);
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Toggle blame gutter" }));
    const blameCell = await waitFor(() => screen.getByText("2024-03-05 Alice"));
    await userEvent.click(blameCell);

    expect(mockInvoke).toHaveBeenCalledWith("read_git_commit_diff", {
      folder: "/workspace",
      hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    await waitFor(() => expect(screen.getByText("No hunks (rename only).")).toBeInTheDocument());
    expect(screen.queryByText("line one")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Back to commit log" }));
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());
  });

  it("shows the diff for the most recently clicked commit even if an earlier, abandoned request resolves later", async () => {
    const HASH_A = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const HASH_B = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    let resolveA: (files: unknown) => void = () => {};
    const diffAPromise = new Promise((resolve) => {
      resolveA = resolve;
    });
    mockInvoke.mockImplementation((cmd: string, args?: { hash?: string }) => {
      if (cmd === "local_read_file") return Promise.resolve("line one\nline two");
      if (cmd === "read_git_blame") {
        return Promise.resolve([
          { line: 1, commitHash: HASH_A, author: "Alice", date: "2024-03-05T00:00:00+00:00" },
          { line: 2, commitHash: HASH_B, author: "Bob", date: "2024-03-06T00:00:00+00:00" },
        ]);
      }
      if (cmd === "read_git_commit_diff") {
        if (args?.hash === HASH_A) return diffAPromise;
        return Promise.resolve([{ path: "b.ts", status: "M", staged: false, hunks: [] }]);
      }
      return Promise.resolve(undefined);
    });
    render(<CodeViewer {...DEFAULT_PROPS} path="/workspace/foo.ts" filename="foo.ts" folder="/workspace" />);
    await waitFor(() => expect(screen.getByText("line one")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Toggle blame gutter" }));

    // Click A's blame cell (its read_git_commit_diff never resolves yet), go
    // back, then click B's — B's diff must win even once A's stale response
    // for the now-abandoned request lands.
    await userEvent.click(await waitFor(() => screen.getByText("2024-03-05 Alice")));
    await waitFor(() => expect(screen.getByText("Loading diff…")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Back to commit log" }));
    await userEvent.click(await waitFor(() => screen.getByText("2024-03-06 Bob")));
    await waitFor(() => expect(screen.getByText("b.ts")).toBeInTheDocument());

    resolveA([{ path: "a.ts", status: "M", staged: false, hunks: [] }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByText("b.ts")).toBeInTheDocument();
    expect(screen.queryByText("a.ts")).not.toBeInTheDocument();
  });

  it("turns the gutter and any open commit diff off when the file changes", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve("content");
      if (cmd === "read_git_blame") return Promise.resolve([]);
      return Promise.resolve(undefined);
    });
    const { rerender } = render(
      <CodeViewer {...DEFAULT_PROPS} path="/workspace/first.ts" filename="first.ts" folder="/workspace" />,
    );
    await waitFor(() => expect(screen.getByText("content")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Toggle blame gutter" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Toggle blame gutter" })).toHaveAttribute("aria-pressed", "true"),
    );

    rerender(<CodeViewer {...DEFAULT_PROPS} path="/workspace/second.ts" filename="second.ts" folder="/workspace" />);
    await waitFor(() => expect(screen.getByText("content")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Toggle blame gutter" })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("CodeViewer pane focus registry", () => {
  it("does nothing when no sessionId is given", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());

    expect(() => focusActivePane("some-session")).not.toThrow();
    expect(document.activeElement).toBe(document.body);
  });

  it("focuses the raw scroll pane when focusActivePane is called for a non-markdown file", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    const { container } = render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());

    focusActivePane("s1");

    expect(document.activeElement).toBe(container.querySelector(".overflow-auto"));
  });

  it("focuses the rendered markdown scroll pane, following the current view mode", async () => {
    mockInvoke.mockResolvedValue("# Hello");
    mockMarkedParse.mockReturnValue("<h1>Hello</h1>");
    const { container } = render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" filename="README.md" />);
    await waitFor(() => expect(document.querySelector(".md-preview")).toBeInTheDocument());

    focusActivePane("s1");
    expect(document.activeElement).toBe(container.querySelector(".overflow-auto"));

    await userEvent.click(screen.getByRole("button", { name: "Raw view" }));
    focusActivePane("s1");
    expect(document.activeElement).toBe(container.querySelector(".overflow-auto"));
  });

  it("unregisters its handler on unmount, so focusActivePane falls back instead of throwing", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    const { unmount } = render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" filename="foo.ts" />);
    await waitFor(() => expect(screen.getByText("const x = 1;")).toBeInTheDocument());
    unmount();

    expect(() => focusActivePane("s1")).not.toThrow();
  });
});

describe("CodeViewer live reload", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts a file watch for the open file and re-reads its content when it changes on disk", async () => {
    let content = "const x = 1;";
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve(content);
      return Promise.resolve(undefined);
    });

    render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" />);
    await act(flushMicrotasks);
    expect(screen.getByText("const x = 1;")).toBeInTheDocument();
    expect(mockInvoke).toHaveBeenCalledWith("start_file_watch", {
      id: `s1:${DEFAULT_PROPS.path}`,
      path: DEFAULT_PROPS.path,
    });

    content = "const x = 2;";
    act(() => {
      fileChangedListener.current!({ payload: { id: `s1:${DEFAULT_PROPS.path}` } });
      vi.advanceTimersByTime(300);
    });
    await act(flushMicrotasks);

    expect(screen.getByText("const x = 2;")).toBeInTheDocument();
  });

  it("ignores a file-changed event for a different watch id", async () => {
    let content = "const x = 1;";
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve(content);
      return Promise.resolve(undefined);
    });

    render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" />);
    await act(flushMicrotasks);
    expect(screen.getByText("const x = 1;")).toBeInTheDocument();

    content = "const x = 2;";
    act(() => {
      fileChangedListener.current!({ payload: { id: "some-other-pane" } });
      vi.advanceTimersByTime(300);
    });
    await act(flushMicrotasks);

    expect(screen.getByText("const x = 1;")).toBeInTheDocument();
  });

  it("falls back to the path as the watch id when no sessionId is given", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} />);
    await act(flushMicrotasks);

    expect(mockInvoke).toHaveBeenCalledWith("start_file_watch", {
      id: `file:${DEFAULT_PROPS.path}`,
      path: DEFAULT_PROPS.path,
    });
  });

  it("does not start a file watch for a remote file", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" remoteHost="host1" />);
    await act(flushMicrotasks);

    expect(mockInvoke).not.toHaveBeenCalledWith("start_file_watch", expect.anything());
  });

  it("stops the file watch on unmount", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    const { unmount } = render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" />);
    await act(flushMicrotasks);
    unmount();
    await act(flushMicrotasks);

    expect(mockInvoke).toHaveBeenCalledWith("stop_file_watch", { id: `s1:${DEFAULT_PROPS.path}` });
  });

  it("collapses two file-changed events arriving within the debounce window into a single reload", async () => {
    let content = "const x = 1;";
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve(content);
      return Promise.resolve(undefined);
    });

    render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" />);
    await act(flushMicrotasks);
    const readCallsAfterMount = mockInvoke.mock.calls.filter(([cmd]) => cmd === "local_read_file").length;

    content = "const x = 2;";
    act(() => {
      fileChangedListener.current!({ payload: { id: `s1:${DEFAULT_PROPS.path}` } });
      vi.advanceTimersByTime(150);
      fileChangedListener.current!({ payload: { id: `s1:${DEFAULT_PROPS.path}` } });
      vi.advanceTimersByTime(150);
    });
    await act(flushMicrotasks);
    // The first event's 300ms timer was cleared by the second before it fired.
    expect(screen.getByText("const x = 1;")).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(150); });
    await act(flushMicrotasks);

    expect(screen.getByText("const x = 2;")).toBeInTheDocument();
    const readCallsAfterReload = mockInvoke.mock.calls.filter(([cmd]) => cmd === "local_read_file").length;
    expect(readCallsAfterReload - readCallsAfterMount).toBe(1);
  });

  it("stops the old file's watch and starts a new one when the pane switches to a different file", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return Promise.resolve("content");
      return Promise.resolve(undefined);
    });

    const { rerender } = render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" path="/a/first.ts" />);
    await act(flushMicrotasks);

    rerender(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" path="/a/second.ts" />);
    await act(flushMicrotasks);

    expect(mockInvoke).toHaveBeenCalledWith("stop_file_watch", { id: "s1:/a/first.ts" });
    expect(mockInvoke).toHaveBeenCalledWith("start_file_watch", { id: "s1:/a/second.ts", path: "/a/second.ts" });

    // A stale event for the old file's watch id must not trigger a reload on the new pane.
    mockInvoke.mockClear();
    act(() => {
      fileChangedListener.current!({ payload: { id: "s1:/a/first.ts" } });
      vi.advanceTimersByTime(300);
    });
    await act(flushMicrotasks);
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "local_read_file")).toHaveLength(0);
  });

  it("recovers from a failed silent reload once a later reload succeeds", async () => {
    let read: () => Promise<string> = () => Promise.resolve("const x = 1;");
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "local_read_file") return read();
      return Promise.resolve(undefined);
    });

    render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" />);
    await act(flushMicrotasks);
    expect(screen.getByText("const x = 1;")).toBeInTheDocument();

    // A silent reload (e.g. the file was briefly gone mid-save) fails...
    read = () => Promise.reject({ code: "io_error", message: "temporarily unavailable" });
    act(() => {
      fileChangedListener.current!({ payload: { id: `s1:${DEFAULT_PROPS.path}` } });
      vi.advanceTimersByTime(300);
    });
    await act(flushMicrotasks);
    expect(screen.getByText("temporarily unavailable")).toBeInTheDocument();
    // ...but the pane keeps its own loading state (no spinner) while stuck on the error.
    expect(document.querySelector("svg.animate-spin")).not.toBeInTheDocument();

    // ...and a later reload that succeeds must clear the error, not get stuck behind it forever.
    read = () => Promise.resolve("const x = 2;");
    act(() => {
      fileChangedListener.current!({ payload: { id: `s1:${DEFAULT_PROPS.path}` } });
      vi.advanceTimersByTime(300);
    });
    await act(flushMicrotasks);

    expect(screen.getByText("const x = 2;")).toBeInTheDocument();
    expect(screen.queryByText("temporarily unavailable")).not.toBeInTheDocument();
  });

  it("issues exactly one start_file_watch and no stop_file_watch under a React StrictMode phantom mount", async () => {
    mockInvoke.mockResolvedValue("const x = 1;");
    render(<CodeViewer {...DEFAULT_PROPS} sessionId="s1" />, { reactStrictMode: true });
    await act(flushMicrotasks);

    const watchCalls = mockInvoke.mock.calls
      .map(([cmd]) => cmd)
      .filter((cmd) => cmd === "start_file_watch" || cmd === "stop_file_watch");
    expect(watchCalls).toEqual(["start_file_watch"]);
  });
});
