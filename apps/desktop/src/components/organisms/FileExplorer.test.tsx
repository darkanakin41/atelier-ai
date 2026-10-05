import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { userEvent } from "@testing-library/user-event";

const { mockInvoke, mockWriteText, mockRevealItemInDir, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockWriteText: vi.fn(),
  mockRevealItemInDir: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mockWriteText }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: mockRevealItemInDir }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

import { FileExplorer } from "./FileExplorer";
import { FILE_DRAG_MIME } from "@/lib/terminalInput";
import { useSettings } from "@/store/settings";

class FakeDataTransfer {
  private store = new Map<string, string>();
  effectAllowed = "";
  setData(type: string, value: string) { this.store.set(type, value); }
  getData(type: string) { return this.store.get(type) ?? ""; }
  get types() { return Array.from(this.store.keys()); }
}

const DIRS_AND_FILES = [
  { name: "src", is_dir: true },
  { name: "package.json", is_dir: false },
];

const NESTED_ENTRIES = [
  { name: "components", is_dir: true },
  { name: "index.ts", is_dir: false },
];

const DEFAULT_PROPS = {
  folder: "/home/user/project",
};

beforeEach(() => {
  mockInvoke.mockReset();
  mockWriteText.mockReset();
  mockWriteText.mockResolvedValue(undefined);
  mockRevealItemInDir.mockReset();
  mockRevealItemInDir.mockResolvedValue(undefined);
  mockToastError.mockReset();
  useSettings.setState({
    layout: { ...useSettings.getState().layout, recentFilesCollapsed: false },
  });
});

describe("FileExplorer", () => {
  it("calls local_read_dir for the root when remoteHost is not provided", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
        folder: "/home/user/project",
        showIgnored: false,
      }),
    );
  });

  it("calls remote_read_dir with host when remoteHost is provided", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<FileExplorer {...DEFAULT_PROPS} remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remote_read_dir", {
        folder: "/home/user/project",
        showIgnored: false,
        host: "dev.example.com",
      }),
    );
  });

  it("shows the root error reason inline with a Retry that re-fetches", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("permission denied"));
    render(<FileExplorer {...DEFAULT_PROPS} />);
    expect(await screen.findByText("Couldn't load files — permission denied")).toBeInTheDocument();

    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("package.json")).toBeInTheDocument();
  });

  it("treats a null directory listing as empty instead of crashing", async () => {
    mockInvoke.mockResolvedValue(null);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("This folder is empty.")).toBeInTheDocument());
  });

  it("shows the empty state when there are no entries and no recents", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("This folder is empty.")).toBeInTheDocument());
  });

  it("assembles items with recents header/separator ahead of dirs and files", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(screen.getByText("package.json")).toBeInTheDocument();
  });

  it("expands a directory in place on click, lazily fetching its children", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    expect(screen.queryByText("components")).not.toBeInTheDocument();

    await userEvent.click(screen.getByText("src"));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
        folder: "/home/user/project/src",
        showIgnored: false,
      }),
    );
    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
    // The root's own file is still there — expanding "src" inserted its
    // children in place rather than replacing the view.
    expect(screen.getByText("package.json")).toBeInTheDocument();
  });

  it("collapses an expanded directory back on a second click", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());

    await userEvent.click(screen.getByText("src"));
    expect(screen.queryByText("components")).not.toBeInTheDocument();
  });

  it("re-fetches a directory every time it's expanded, so files written after the first look show up", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src")); // collapse

    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) => {
      if (args.folder === "/home/user/project") return Promise.resolve(DIRS_AND_FILES);
      if (args.folder === "/home/user/project/src") return Promise.resolve([{ name: "new-file.ts", is_dir: false }]);
      return Promise.resolve([]);
    });
    await userEvent.click(screen.getByText("src")); // re-expand

    await waitFor(() => expect(screen.getByText("new-file.ts")).toBeInTheDocument());
    expect(screen.queryByText("components")).not.toBeInTheDocument();
  });

  describe("hover prefetch (#410)", () => {
    it("prefetches a collapsed directory's children after a hover delay", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      mockInvoke.mockClear();

      await userEvent.hover(screen.getByText("src"));

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
          folder: "/home/user/project/src",
          showIgnored: false,
        }),
      );
      // Clicking afterwards must not be blocked on a second fetch — the
      // point of prefetching is that the click-time expand is instant.
      await userEvent.click(screen.getByText("src"));
      expect(screen.getByText("components")).toBeInTheDocument();
    });

    it("does not prefetch if the mouse leaves before the hover delay elapses", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      mockInvoke.mockClear();

      const row = screen.getByText("src");
      await userEvent.hover(row);
      await userEvent.unhover(row);

      // Give the debounce window time to have fired if it were going to.
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("does not prefetch an already-expanded directory", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      await userEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
      mockInvoke.mockClear();

      await userEvent.hover(screen.getByText("src"));
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("does not re-prefetch a directory whose children are already cached", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      // Expand then collapse — this leaves "src"'s children cached in
      // childrenByPath while the row itself is collapsed again.
      await userEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
      await userEvent.click(screen.getByText("src"));
      expect(screen.queryByText("components")).not.toBeInTheDocument();
      mockInvoke.mockClear();

      await userEvent.hover(screen.getByText("src"));
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("prefetches on keyboard focus as well as mouse hover", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      mockInvoke.mockClear();

      fireEvent.focus(screen.getByText("src").closest("button")!);

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
          folder: "/home/user/project/src",
          showIgnored: false,
        }),
      );
    });

    it("cancels a pending prefetch on blur", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      mockInvoke.mockClear();

      const button = screen.getByText("src").closest("button")!;
      fireEvent.focus(button);
      fireEvent.blur(button);

      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("cancels a pending prefetch when the folder changes before the delay elapses", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) => {
        if (args.folder === "/home/user/project") return Promise.resolve(DIRS_AND_FILES);
        if (args.folder === "/home/other/project") return Promise.resolve([]);
        return Promise.resolve(NESTED_ENTRIES);
      });
      const { rerender } = render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      fireEvent.mouseEnter(screen.getByText("src").closest("button")!);
      mockInvoke.mockClear();

      // Switch folders before the 200ms hover delay elapses — a stale timer
      // firing afterwards must not fetch "src" against the *old* folder's
      // fetchDir closure and pollute the new folder's cache under the same
      // relative-path key.
      rerender(<FileExplorer {...DEFAULT_PROPS} folder="/home/other/project" />);
      await waitFor(() => expect(screen.getByText("This folder is empty.")).toBeInTheDocument());
      mockInvoke.mockClear();

      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(mockInvoke).not.toHaveBeenCalledWith("local_read_dir", {
        folder: "/home/user/project/src",
        showIgnored: false,
      });
    });

    it("also works for remote workspaces, via remote_read_dir", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} remoteHost="myhost" />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      mockInvoke.mockClear();

      await userEvent.hover(screen.getByText("src"));

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("remote_read_dir", {
          folder: "/home/user/project/src",
          host: "myhost",
          showIgnored: false,
        }),
      );
    });
  });

  it("handleFileClick reports the file's full path for a nested file", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    const onFileSelect = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} onFileSelect={onFileSelect} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());

    await userEvent.click(screen.getByText("index.ts"));
    expect(onFileSelect).toHaveBeenCalledWith({
      name: "index.ts",
      path: "/home/user/project/src/index.ts",
    });
  });

  it("handleFileClick reports the root path for a root-level file", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onFileSelect = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} onFileSelect={onFileSelect} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());
    await userEvent.click(screen.getByText("package.json"));
    expect(onFileSelect).toHaveBeenCalledWith({
      name: "package.json",
      path: "/home/user/project/package.json",
    });
  });

  it("highlights the file matching selectedPath", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        selectedPath="/home/user/project/package.json"
      />,
    );
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());
    const button = screen.getByText("package.json").closest("button");
    expect(button?.className).toContain("bg-muted");
  });

  it("does not highlight a same-named file in a different directory (selection compares by absolute path)", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) => {
      if (args.folder === "/home/user/project") {
        return Promise.resolve([
          { name: "a", is_dir: true },
          { name: "b", is_dir: true },
        ]);
      }
      return Promise.resolve([{ name: "index.ts", is_dir: false }]);
    });
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        selectedPath="/home/user/project/a/index.ts"
      />,
    );
    await waitFor(() => expect(screen.getByText("b")).toBeInTheDocument());
    await userEvent.click(screen.getByText("b"));
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());
    const button = screen.getByText("index.ts").closest("button");
    expect(button?.className).not.toContain("bg-muted");
  });

  it("shows a breadcrumb ancestor for the selected file's directory, expanding it on click", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        selectedPath="/home/user/project/src/components/Foo.tsx"
      />,
    );
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    // "components" is already visible once, as a breadcrumb ancestor, even
    // though the tree hasn't expanded into it yet.
    expect(screen.getAllByText("components")).toHaveLength(1);

    const crumb = screen.getAllByRole("button", { name: "src" })[0];
    expect(crumb).toHaveAttribute("title", "src");
    await userEvent.click(crumb);

    // Clicking the "src" breadcrumb expands the tree down to "components",
    // so its name now also appears as a row in the tree.
    await waitFor(() => expect(screen.getAllByText("components")).toHaveLength(2));
  });

  it("clicking a deeper breadcrumb segment expands every ancestor in one go", async () => {
    const COMPONENTS_ENTRIES = [{ name: "Foo.tsx", is_dir: false }];
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) => {
      if (args.folder === "/home/user/project") return Promise.resolve(DIRS_AND_FILES);
      if (args.folder === "/home/user/project/src") return Promise.resolve(NESTED_ENTRIES);
      if (args.folder === "/home/user/project/src/components") return Promise.resolve(COMPONENTS_ENTRIES);
      return Promise.resolve([]);
    });
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        selectedPath="/home/user/project/src/components/Foo.tsx"
      />,
    );
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    expect(screen.queryByText("index.ts")).not.toBeInTheDocument();

    // "components" appears once so far — only as a breadcrumb ancestor.
    const componentsCrumb = screen.getAllByRole("button", { name: "components" })[0];
    await userEvent.click(componentsCrumb);

    // Clicking the deepest crumb expands both "src" and "src/components" in
    // a single jump, without needing to click "src" first.
    await waitFor(() => expect(screen.getByText("Foo.tsx")).toBeInTheDocument());
    expect(screen.getByText("index.ts")).toBeInTheDocument();
  });

  it("shows a per-directory error row (not the whole-panel error) when a nested fetch fails", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.reject(new Error("permission denied")),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.click(screen.getByText("src"));

    await waitFor(() => expect(screen.getAllByText("Error reading directory.")).toHaveLength(1));
    // The root's own content is still visible — the error is scoped to the
    // failed subdirectory, not the whole panel.
    expect(screen.getByText("package.json")).toBeInTheDocument();

    fireEvent.focus(screen.getByText("Error reading directory."));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("permission denied");
  });

  it("renders a distinct icon color for recognized file extensions", async () => {
    mockInvoke.mockResolvedValue([
      { name: "index.ts", is_dir: false },
      { name: "README.md", is_dir: false },
    ]);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());

    const tsIcon = screen.getByText("index.ts").closest("button")?.querySelector("svg");
    const mdIcon = screen.getByText("README.md").closest("button")?.querySelector("svg");

    expect(tsIcon).toBeTruthy();
    expect(mdIcon).toBeTruthy();
    expect(tsIcon?.style.color).not.toBe(mdIcon?.style.color);
  });

  it("renders a distinct icon color for recognized file extensions in the recent-files list", async () => {
    mockInvoke.mockResolvedValue([]);
    const recentFiles = [
      { name: "index.ts", path: "/home/user/project/index.ts" },
      { name: "README.md", path: "/home/user/project/README.md" },
    ];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());

    const tsIcon = screen.getByText("index.ts").closest("button")?.querySelector("svg");
    const mdIcon = screen.getByText("README.md").closest("button")?.querySelector("svg");

    expect(tsIcon).toBeTruthy();
    expect(mdIcon).toBeTruthy();
    expect(tsIcon?.style.color).not.toBe(mdIcon?.style.color);
  });

  it("cancels a stale in-flight request for a directory when it's collapsed and re-expanded before the first resolves", async () => {
    let resolveFirst!: (value: typeof NESTED_ENTRIES) => void;
    const firstPromise = new Promise<typeof NESTED_ENTRIES>((resolve) => {
      resolveFirst = resolve;
    });
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) => {
      if (args.folder === "/home/user/project") return Promise.resolve(DIRS_AND_FILES);
      if (args.folder === "/home/user/project/src") return firstPromise;
      return Promise.resolve([]);
    });

    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.click(screen.getByText("src")); // expand -> fetch #1 in flight
    await userEvent.click(screen.getByText("src")); // collapse
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) => {
      if (args.folder === "/home/user/project") return Promise.resolve(DIRS_AND_FILES);
      if (args.folder === "/home/user/project/src") return Promise.resolve([{ name: "second.txt", is_dir: false }]);
      return Promise.resolve([]);
    });
    await userEvent.click(screen.getByText("src")); // re-expand -> fetch #2

    await waitFor(() => expect(screen.getByText("second.txt")).toBeInTheDocument());

    resolveFirst(NESTED_ENTRIES);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.queryByText("components")).not.toBeInTheDocument();
    expect(screen.getByText("second.txt")).toBeInTheDocument();
  });

  it("makes a file row draggable and sets its absolute path on drag start", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    const button = screen.getByText("package.json").closest("button")!;
    expect(button).toHaveAttribute("draggable", "true");

    const dataTransfer = new FakeDataTransfer();
    fireEvent.dragStart(button, { dataTransfer });
    expect(dataTransfer.getData(FILE_DRAG_MIME)).toBe("/home/user/project/package.json");
    expect(dataTransfer.getData("text/plain")).toBe("/home/user/project/package.json");
    expect(dataTransfer.effectAllowed).toBe("copy");
  });

  it("sets the path under the expanded directory when dragging a nested file", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());

    const dataTransfer = new FakeDataTransfer();
    fireEvent.dragStart(screen.getByText("index.ts").closest("button")!, { dataTransfer });
    expect(dataTransfer.getData(FILE_DRAG_MIME)).toBe("/home/user/project/src/index.ts");
  });

  it("does not make a directory row draggable", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    const button = screen.getByText("src").closest("button")!;
    expect(button).not.toHaveAttribute("draggable", "true");
  });

  it("makes a recent-file row draggable and sets its stored path on drag start", async () => {
    mockInvoke.mockResolvedValue([]);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

    const dataTransfer = new FakeDataTransfer();
    fireEvent.dragStart(screen.getByText("notes.md").closest("button")!, { dataTransfer });
    expect(dataTransfer.getData(FILE_DRAG_MIME)).toBe("/home/user/project/notes.md");
  });

  it("re-fetches with showIgnored true when the Show ignored files toggle is clicked", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
        folder: "/home/user/project",
        showIgnored: false,
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Show ignored files" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
        folder: "/home/user/project",
        showIgnored: true,
      }),
    );
    expect(screen.getByRole("button", { name: "Hide ignored files" })).toBeInTheDocument();
  });

  it("re-fetches an already-expanded directory too when showIgnored is toggled", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Show ignored files" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("local_read_dir", {
        folder: "/home/user/project/src",
        showIgnored: true,
      }),
    );
  });

  it("computes the same absolute path for the dragged file whether the workspace is local or remote", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const { rerender } = render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    const localDt = new FakeDataTransfer();
    fireEvent.dragStart(screen.getByText("package.json").closest("button")!, { dataTransfer: localDt });

    rerender(<FileExplorer {...DEFAULT_PROPS} remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    const remoteDt = new FakeDataTransfer();
    fireEvent.dragStart(screen.getByText("package.json").closest("button")!, { dataTransfer: remoteDt });

    expect(remoteDt.getData(FILE_DRAG_MIME)).toBe(localDt.getData(FILE_DRAG_MIME));
  });

  it("shows a 'Show diff' context-menu item for a file with a git status, calling onShowDiff with its relative path", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onShowDiff = vi.fn();
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        gitStatus={{ "package.json": "M" }}
        onShowDiff={onShowDiff}
      />,
    );
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Show diff"));
    expect(onShowDiff).toHaveBeenCalledWith("package.json");
  });

  it("does not show a 'Show diff' context-menu item for a file with no git status", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onShowDiff = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} onShowDiff={onShowDiff} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(screen.queryByText("Show diff")).not.toBeInTheDocument();
  });

  it("narrows entries to those matching the filter, case-insensitively", async () => {
    mockInvoke.mockResolvedValue([
      { name: "src", is_dir: true },
      { name: "package.json", is_dir: false },
      { name: "README.md", is_dir: false },
    ]);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "READ");

    expect(screen.getByText("README.md")).toBeInTheDocument();
    expect(screen.queryByText("src")).not.toBeInTheDocument();
    expect(screen.queryByText("package.json")).not.toBeInTheDocument();
  });

  it("keeps the Recent group visible after expanding a directory (#317)", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    expect(screen.getByText("Recent")).toBeInTheDocument();

    await userEvent.click(screen.getByText("src"));

    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(screen.getByText("notes.md")).toBeInTheDocument();
  });

  it("collapses the Recent group on click, hiding its rows but keeping the header, and persists the setting", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

    const toggle = screen.getByRole("button", { name: "Recent" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(toggle);

    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();
    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(useSettings.getState().layout.recentFilesCollapsed).toBe(true);
  });

  it("keeps DOM focus on the Recent toggle after clicking it, instead of yanking it onto the active tree row", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

    const toggle = screen.getByRole("button", { name: "Recent" });
    await userEvent.click(toggle);

    expect(toggle).toHaveFocus();
  });

  it("expands the Recent group again on a second click", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

    const toggle = screen.getByRole("button", { name: "Recent" });
    await userEvent.click(toggle);
    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();

    await userEvent.click(toggle);
    expect(screen.getByText("notes.md")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the Recent group collapsed while expanding a directory", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Recent" }));
    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();

    await userEvent.click(screen.getByText("src"));

    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
    expect(screen.getByText("Recent")).toBeInTheDocument();
    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();
  });

  it("renders the Recent group already collapsed when the persisted setting says so", async () => {
    useSettings.setState({
      layout: { ...useSettings.getState().layout, recentFilesCollapsed: true },
    });
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("Recent")).toBeInTheDocument());

    expect(screen.queryByText("notes.md")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recent" })).toHaveAttribute("aria-expanded", "false");
  });

  it("hides the Recent section while a filter is active", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("Recent")).toBeInTheDocument());

    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "package");

    expect(screen.queryByText("Recent")).not.toBeInTheDocument();
    expect(screen.getByText("package.json")).toBeInTheDocument();
  });

  it("shows a 'No matches.' empty state when the filter matches nothing", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "zzz-no-match");

    expect(screen.getByText("No matches.")).toBeInTheDocument();
  });

  it("clears the filter when switching to a different workspace folder", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const { rerender } = render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "package");
    expect(screen.getByRole("textbox", { name: "Filter files" })).toHaveValue("package");

    rerender(<FileExplorer {...DEFAULT_PROPS} folder="/home/user/other-project" />);

    expect(screen.getByRole("textbox", { name: "Filter files" })).toHaveValue("");
  });

  it("filters an expanded nested directory's own listing independently", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
    expect(screen.getByText("index.ts")).toBeInTheDocument();

    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "components");

    expect(screen.getByText("components")).toBeInTheDocument();
    expect(screen.queryByText("index.ts")).not.toBeInTheDocument();
    // "src" itself doesn't match "components", but stays visible because
    // it's expanded — otherwise its matching child would be unreachable.
    expect(screen.getByText("src")).toBeInTheDocument();
    expect(screen.queryByText("package.json")).not.toBeInTheDocument();
  });

  it("shows the full contents of a directory that matches the filter by name, instead of a false 'No matches.'", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());

    // Filtering for "src" itself must not hide src's own children behind a
    // "No matches." row just because neither of them contains "src".
    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "src");

    expect(screen.getByText("src")).toBeInTheDocument();
    expect(screen.getByText("components")).toBeInTheDocument();
    expect(screen.getByText("index.ts")).toBeInTheDocument();
    expect(screen.queryByText("No matches.")).not.toBeInTheDocument();
  });

  it("reports a genuinely empty directory as 'Empty.', not 'No matches.', even while a filter is active", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project" ? Promise.resolve(DIRS_AND_FILES) : Promise.resolve([]),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("Empty.")).toBeInTheDocument());

    // "src" itself doesn't match "zzz", but stays expanded/visible; its
    // (genuinely empty) contents should still read "Empty.", not "No
    // matches." — no filtering actually applied inside a matched-by-
    // expansion-only directory whose real content is simply nothing.
    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "zzz-no-match");

    expect(screen.getByText("src")).toBeInTheDocument();
    expect(screen.getByText("Empty.")).toBeInTheDocument();
  });

  it("does not show a 'Show diff' context-menu item when onShowDiff is not provided, even with a git status", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} gitStatus={{ "package.json": "M" }} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(screen.queryByText("Show diff")).not.toBeInTheDocument();
  });

  it("copies the absolute path when 'Copy path' is clicked", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Copy path"));

    expect(mockWriteText).toHaveBeenCalledWith("/home/user/project/package.json");
  });

  it("copies the relative path when 'Copy relative path' is clicked", async () => {
    mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
      args.folder === "/home/user/project"
        ? Promise.resolve(DIRS_AND_FILES)
        : Promise.resolve(NESTED_ENTRIES),
    );
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("index.ts").closest("button")!);
    fireEvent.click(await screen.findByText("Copy relative path"));

    expect(mockWriteText).toHaveBeenCalledWith("src/index.ts");
  });

  it("shows an error toast when copying the path fails", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    mockWriteText.mockRejectedValue(new Error("clipboard unavailable"));
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Copy path"));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Couldn't copy path"));
  });

  it("shows an error toast when copying the relative path fails", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    mockWriteText.mockRejectedValue(new Error("clipboard unavailable"));
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Copy relative path"));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Couldn't copy path"));
  });

  it("reveals the file in the OS file manager when 'Reveal in file manager' is clicked", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Reveal in file manager"));

    expect(mockRevealItemInDir).toHaveBeenCalledWith("/home/user/project/package.json");
  });

  it("does not show 'Reveal in file manager' for a remote workspace", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(await screen.findByText("Copy path")).toBeInTheDocument();
    expect(screen.queryByText("Reveal in file manager")).not.toBeInTheDocument();
  });

  it("does not show 'Open in JetBrains' for a remote workspace even when onOpenInJetBrains is provided", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onOpenInJetBrains = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} remoteHost="dev.example.com" onOpenInJetBrains={onOpenInJetBrains} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(await screen.findByText("Copy path")).toBeInTheDocument();
    expect(screen.queryByText("Open in JetBrains")).not.toBeInTheDocument();
  });

  it("shows an error toast when revealing the file fails", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    mockRevealItemInDir.mockRejectedValue(new Error("not supported"));
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Reveal in file manager"));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Couldn't reveal file"));
  });

  it("does not show 'Open in JetBrains' when onOpenInJetBrains is not provided", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(screen.queryByText("Open in JetBrains")).not.toBeInTheDocument();
  });

  it("calls onOpenInJetBrains with the file's absolute path", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onOpenInJetBrains = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} onOpenInJetBrains={onOpenInJetBrains} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Open in JetBrains"));

    expect(onOpenInJetBrains).toHaveBeenCalledWith("/home/user/project/package.json");
  });

  it("does not show 'Insert into terminal' when onInsertIntoTerminal is not provided", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(screen.queryByText("Insert into terminal")).not.toBeInTheDocument();
  });

  it("calls onInsertIntoTerminal with the file's absolute path", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onInsertIntoTerminal = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} onInsertIntoTerminal={onInsertIntoTerminal} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    fireEvent.click(await screen.findByText("Insert into terminal"));

    expect(onInsertIntoTerminal).toHaveBeenCalledWith("/home/user/project/package.json");
  });

  describe("keyboard navigation", () => {
    it("renders the list as a tree with treeitem rows", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      expect(screen.getByRole("tree", { name: "Files" })).toBeInTheDocument();
      expect(screen.getAllByRole("treeitem")).toHaveLength(2);
    });

    it("makes only the first row a tab stop, every other row unreachable by Tab", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      const pkgRow = screen.getByText("package.json").closest("button")!;
      expect(srcRow).toHaveAttribute("tabIndex", "0");
      expect(pkgRow).toHaveAttribute("tabIndex", "-1");
    });

    it("moves the roving tab stop and DOM focus to the next row on ArrowDown", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      const pkgRow = screen.getByText("package.json").closest("button")!;
      srcRow.focus();
      fireEvent.keyDown(srcRow, { key: "ArrowDown" });

      await waitFor(() => expect(pkgRow).toHaveFocus());
      expect(pkgRow).toHaveAttribute("tabIndex", "0");
      expect(srcRow).toHaveAttribute("tabIndex", "-1");
    });

    it("moves focus back up on ArrowUp and stops at the first row", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      const pkgRow = screen.getByText("package.json").closest("button")!;
      pkgRow.focus();
      fireEvent.keyDown(pkgRow, { key: "ArrowUp" });
      await waitFor(() => expect(srcRow).toHaveFocus());

      fireEvent.keyDown(srcRow, { key: "ArrowUp" });
      expect(srcRow).toHaveFocus();
    });

    it("does not move past the last row on ArrowDown", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const pkgRow = screen.getByText("package.json").closest("button")!;
      pkgRow.focus();
      fireEvent.keyDown(pkgRow, { key: "ArrowDown" });
      expect(pkgRow).toHaveFocus();
    });

    it("Enter on the focused directory row expands it", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      srcRow.focus();
      fireEvent.keyDown(srcRow, { key: "Enter" });
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
    });

    it("ArrowRight expands a collapsed directory row without moving focus off it", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      srcRow.focus();
      fireEvent.keyDown(srcRow, { key: "ArrowRight" });
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());
      expect(srcRow).toHaveFocus();
    });

    it("ArrowLeft collapses an expanded directory row", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      await userEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      srcRow.focus();
      fireEvent.keyDown(srcRow, { key: "ArrowLeft" });
      expect(screen.queryByText("components")).not.toBeInTheDocument();
    });

    it("ArrowRight/ArrowLeft on a focused file row does nothing", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

      const pkgRow = screen.getByText("package.json").closest("button")!;
      pkgRow.focus();
      fireEvent.keyDown(pkgRow, { key: "ArrowRight" });
      fireEvent.keyDown(pkgRow, { key: "ArrowLeft" });
      expect(pkgRow).toHaveFocus();
    });

    it("Enter on the focused file row selects it", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      const onFileSelect = vi.fn();
      render(<FileExplorer {...DEFAULT_PROPS} onFileSelect={onFileSelect} />);
      await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

      const pkgRow = screen.getByText("package.json").closest("button")!;
      pkgRow.focus();
      fireEvent.keyDown(pkgRow, { key: "Enter" });
      expect(onFileSelect).toHaveBeenCalledWith({
        name: "package.json",
        path: "/home/user/project/package.json",
      });
    });

    it("'/' focuses the filter input", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      srcRow.focus();
      fireEvent.keyDown(srcRow, { key: "/" });

      expect(screen.getByRole("textbox", { name: "Filter files" })).toHaveFocus();
    });

    it("clicking a row makes it the new roving tab stop", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      const pkgRow = screen.getByText("package.json").closest("button")!;
      await userEvent.click(pkgRow);

      expect(pkgRow).toHaveAttribute("tabIndex", "0");
      expect(srcRow).toHaveAttribute("tabIndex", "-1");
    });

    it("resets the roving tab stop to the first row once the previously active row disappears (e.g. collapsed away)", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      await userEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());

      const componentsRow = screen.getByText("components").closest("button")!;
      await userEvent.click(componentsRow);
      expect(componentsRow).toHaveAttribute("tabIndex", "0");

      // Collapsing "src" removes the "components" row entirely.
      await userEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.queryByText("components")).not.toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      expect(srcRow).toHaveAttribute("tabIndex", "0");
    });

    it("recovers DOM focus onto the new active row when the focused row is removed by a mouse click elsewhere (e.g. an ancestor collapsing)", async () => {
      mockInvoke.mockImplementation((_cmd: string, args: { folder: string }) =>
        args.folder === "/home/user/project"
          ? Promise.resolve(DIRS_AND_FILES)
          : Promise.resolve(NESTED_ENTRIES),
      );
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
      await userEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.getByText("components")).toBeInTheDocument());

      const componentsRow = screen.getByText("components").closest("button")!;
      componentsRow.focus();
      expect(componentsRow).toHaveFocus();

      // A plain click (unlike userEvent.click) doesn't itself move focus,
      // so this reproduces "the ancestor collapses while focus is on a
      // descendant elsewhere" without the click itself masking the issue.
      fireEvent.click(screen.getByText("src"));
      await waitFor(() => expect(screen.queryByText("components")).not.toBeInTheDocument());

      const srcRow = screen.getByText("src").closest("button")!;
      await waitFor(() => expect(srcRow).toHaveFocus());
    });

    it("moves from the last recent file straight into the first tree row on ArrowDown, skipping the separator", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
      render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
      await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

      const notesRow = screen.getByText("notes.md").closest("button")!;
      const srcRow = screen.getByText("src").closest("button")!;
      notesRow.focus();
      fireEvent.keyDown(notesRow, { key: "ArrowDown" });

      await waitFor(() => expect(srcRow).toHaveFocus());
    });

    it("moves from the first tree row back up to the last recent file on ArrowUp", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
      render(<FileExplorer {...DEFAULT_PROPS} recentFiles={recentFiles} />);
      await waitFor(() => expect(screen.getByText("notes.md")).toBeInTheDocument());

      const notesRow = screen.getByText("notes.md").closest("button")!;
      const srcRow = screen.getByText("src").closest("button")!;
      srcRow.focus();
      fireEvent.keyDown(srcRow, { key: "ArrowUp" });

      await waitFor(() => expect(notesRow).toHaveFocus());
    });

    it("leaves no row as a tab stop while the filter matches nothing, without throwing", async () => {
      mockInvoke.mockResolvedValue(DIRS_AND_FILES);
      render(<FileExplorer {...DEFAULT_PROPS} />);
      await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

      await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "zzz-no-match");
      await waitFor(() => expect(screen.getByText("No matches.")).toBeInTheDocument());

      expect(screen.queryByRole("treeitem")).not.toBeInTheDocument();

      await userEvent.clear(screen.getByRole("textbox", { name: "Filter files" }));
      await waitFor(() => expect(screen.getByText("src").closest("button")).toHaveAttribute("tabIndex", "0"));
    });
  });
});
