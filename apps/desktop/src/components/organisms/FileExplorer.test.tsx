import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { userEvent } from "@testing-library/user-event";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

import { FileExplorer } from "./FileExplorer";
import { FILE_DRAG_MIME } from "@/lib/terminalInput";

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

const DEFAULT_PROPS = {
  folder: "/home/user/project",
  currentPath: [] as string[],
  onNavigate: vi.fn(),
};

beforeEach(() => {
  mockInvoke.mockReset();
  DEFAULT_PROPS.onNavigate.mockClear();
});

describe("FileExplorer", () => {
  it("calls local_read_dir when remoteHost is not provided", async () => {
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

  it("shows the error branch when invoke rejects", async () => {
    mockInvoke.mockRejectedValue(new Error("permission denied"));
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("Error reading directory.")).toBeInTheDocument());
    fireEvent.focus(screen.getByText("Error reading directory."));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("permission denied");
  });

  it("shows the empty state when there are no entries and no recents", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<FileExplorer {...DEFAULT_PROPS} />);
    await waitFor(() => expect(screen.getByText("Empty.")).toBeInTheDocument());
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

  it("calls onNavigate with the parent path when the Go up button is clicked", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} currentPath={["src", "components"]} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Go up" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Go up" }));
    expect(DEFAULT_PROPS.onNavigate).toHaveBeenCalledWith(["src"]);
  });

  it("does not show recents when currentPath is not at root", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const recentFiles = [{ name: "notes.md", path: "/home/user/project/notes.md" }];
    render(<FileExplorer {...DEFAULT_PROPS} currentPath={["src"]} recentFiles={recentFiles} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());
    expect(screen.queryByText("Recent")).not.toBeInTheDocument();
  });

  it("handleFileClick joins the current path and calls onFileSelect with the full path", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onFileSelect = vi.fn();
    render(
      <FileExplorer {...DEFAULT_PROPS} currentPath={["src"]} onFileSelect={onFileSelect} />,
    );
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());
    await userEvent.click(screen.getByText("package.json"));
    expect(onFileSelect).toHaveBeenCalledWith({
      name: "package.json",
      path: "/home/user/project/src/package.json",
    });
  });

  it("handleFileClick joins the root path when currentPath is empty", async () => {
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
    mockInvoke.mockResolvedValue([
      { name: "a", is_dir: true },
      { name: "b", is_dir: true },
      { name: "index.ts", is_dir: false },
    ]);
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        currentPath={["b"]}
        selectedPath="/home/user/project/a/index.ts"
      />,
    );
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());
    const button = screen.getByText("index.ts").closest("button");
    expect(button?.className).not.toContain("bg-muted");
  });

  it("highlights the file matching selectedPath by absolute path even when two directories share a filename", async () => {
    mockInvoke.mockResolvedValue([{ name: "index.ts", is_dir: false }]);
    render(
      <FileExplorer
        {...DEFAULT_PROPS}
        currentPath={["b"]}
        selectedPath="/home/user/project/b/index.ts"
      />,
    );
    await waitFor(() => expect(screen.getByText("index.ts")).toBeInTheDocument());
    const button = screen.getByText("index.ts").closest("button");
    expect(button?.className).toContain("bg-muted");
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

  it("navigating into a directory calls onNavigate with the appended path", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const onNavigate = vi.fn();
    render(<FileExplorer {...DEFAULT_PROPS} onNavigate={onNavigate} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());
    await userEvent.click(screen.getByText("src"));
    expect(onNavigate).toHaveBeenCalledWith(["src"]);
  });

  it("cancels a stale in-flight request when currentPath changes before it resolves", async () => {
    let resolveFirst!: (value: typeof DIRS_AND_FILES) => void;
    const firstPromise = new Promise<typeof DIRS_AND_FILES>((resolve) => {
      resolveFirst = resolve;
    });
    mockInvoke.mockReturnValueOnce(firstPromise);
    mockInvoke.mockResolvedValueOnce([{ name: "second.txt", is_dir: false }]);

    const { rerender } = render(<FileExplorer {...DEFAULT_PROPS} currentPath={[]} />);
    rerender(<FileExplorer {...DEFAULT_PROPS} currentPath={["src"]} />);

    await waitFor(() => expect(screen.getByText("second.txt")).toBeInTheDocument());

    resolveFirst(DIRS_AND_FILES);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.queryByText("package.json")).not.toBeInTheDocument();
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

  it("sets the path under the current directory when dragging a nested file", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} currentPath={["src"]} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    const dataTransfer = new FakeDataTransfer();
    fireEvent.dragStart(screen.getByText("package.json").closest("button")!, { dataTransfer });
    expect(dataTransfer.getData(FILE_DRAG_MIME)).toBe("/home/user/project/src/package.json");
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

  it("clears the filter when navigating to a different directory", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    const { rerender } = render(<FileExplorer {...DEFAULT_PROPS} currentPath={[]} />);
    await waitFor(() => expect(screen.getByText("src")).toBeInTheDocument());

    await userEvent.type(screen.getByRole("textbox", { name: "Filter files" }), "package");
    expect(screen.getByRole("textbox", { name: "Filter files" })).toHaveValue("package");

    rerender(<FileExplorer {...DEFAULT_PROPS} currentPath={["src"]} />);

    expect(screen.getByRole("textbox", { name: "Filter files" })).toHaveValue("");
  });

  it("does not show a 'Show diff' context-menu item when onShowDiff is not provided, even with a git status", async () => {
    mockInvoke.mockResolvedValue(DIRS_AND_FILES);
    render(<FileExplorer {...DEFAULT_PROPS} gitStatus={{ "package.json": "M" }} />);
    await waitFor(() => expect(screen.getByText("package.json")).toBeInTheDocument());

    fireEvent.contextMenu(screen.getByText("package.json").closest("button")!);
    expect(screen.queryByText("Show diff")).not.toBeInTheDocument();
  });
});
