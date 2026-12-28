import { screen, fireEvent, act, waitFor } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DiffPanel } from "./DiffPanel";
import type { FileDiff } from "@/lib/gitDiff";
import { commitDrafts } from "@/lib/commitDrafts";
import { folderPair, type SharedFileView } from "@/lib/sharedChanges";
import { useSharedChanges } from "@/store/sharedChanges";
import { useDiffReviews } from "@/store/diffReviews";

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/highlight", async () => {
  const actual = await vi.importActual<typeof import("@/lib/highlight")>("@/lib/highlight");
  return { ...actual, getHljs: mockGetHljs };
});

const { mockCopyText, mockToastSuccess, mockToastError } = vi.hoisted(() => ({
  mockCopyText: vi.fn(),
  mockToastSuccess: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@/lib/terminalClipboard", () => ({ copyText: mockCopyText }));
vi.mock("sonner", () => ({ toast: { success: mockToastSuccess, error: mockToastError } }));

type ResizeCallback = (entries: { contentRect: { width: number } }[]) => void;
const { resizeCallbacks } = vi.hoisted(() => ({ resizeCallbacks: [] as ResizeCallback[] }));
class FakeResizeObserver {
  constructor(callback: ResizeCallback) {
    resizeCallbacks.push(callback);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", FakeResizeObserver);

function reportContentWidth(width: number) {
  act(() => {
    resizeCallbacks[resizeCallbacks.length - 1]?.([{ contentRect: { width } }]);
  });
}

beforeEach(() => {
  useDiffReviews.setState({ reviews: {}, loaded: true });
  commitDrafts.clear();
  mockGetHljs.mockClear();
  mockCopyText.mockClear();
  mockToastSuccess.mockClear();
  mockToastError.mockClear();
  resizeCallbacks.length = 0;
});

type AllScopeOverrides = Partial<Omit<React.ComponentProps<typeof DiffPanel>, "scope">>;

const files: FileDiff[] = [
  {
    path: "src/a.rs",
    status: "M", staged: false,
    hunks: [
      {
        header: "@@ -1,2 +1,2 @@",
        lines: [
          { origin: "-", content: "old", oldLineno: 1, newLineno: null },
          { origin: "+", content: "new", oldLineno: null, newLineno: 1 },
        ],
      },
    ],
  },
  { path: "src/b.rs", status: "A", staged: false, hunks: [{ header: "@@ -0,0 +1,1 @@", lines: [{ origin: "+", content: "hi", oldLineno: null, newLineno: 1 }] }] },
];

describe("files shared with another agent", () => {
  const twoFiles: FileDiff[] = [files[0], { ...files[0], path: "src/b.rs" }];
  const shared = (path: string, overlaps: boolean, folder = "/other"): SharedFileView => ({
    pair: folderPair("/own", folder),
    base: "0",
    file: { leftPath: path, rightPath: path, overlaps },
    path,
    folder: "/own",
    otherName: `Agent in ${folder}`,
    otherPath: path,
    otherFolder: folder,
    otherBranch: "feat/other",
  });
  const renderShared = (sharedFiles: SharedFileView[]) =>
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="/own:" files={twoFiles} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} sharedFiles={sharedFiles} />,
    );

  it("tags the shared files in the list, and explains the selected one", () => {
    renderShared([shared("src/b.rs", true), shared("src/b.rs", false, "/third"), shared("src/gone.rs", true)]);
    expect(screen.getAllByText(/^\d agents$/)).toHaveLength(1);
    expect(screen.getByText("3 agents")).toHaveAttribute("data-tone", "warning");
    expect(screen.queryByText(/is changing this file too/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("3 agents"));
    expect(screen.getByText("Agent in /other is changing this file too")).toBeInTheDocument();
    expect(screen.getByText("Agent in /third changes another part of this file.")).toBeInTheDocument();
  });

  it("keeps the tag quiet when the agents change separate parts", () => {
    renderShared([shared("src/a.rs", false)]);
    expect(screen.getByText("2 agents")).toHaveAttribute("data-tone", "neutral");
  });

  it("moves the focus to the file list when the file is ignored", () => {
    useSharedChanges.setState({ ignored: {} });
    renderShared([shared("src/a.rs", true)]);
    fireEvent.click(screen.getByRole("button", { name: /^Ignore this file/ }));
    expect(screen.getByTestId("diff-file-items")).toHaveFocus();
  });

  it("says it in the file select of a narrow panel", () => {
    renderShared([shared("src/a.rs", true)]);
    reportContentWidth(400);
    expect(screen.getByRole("option", { name: /a\.rs .* · 2 agents$/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /b\.rs/ })).not.toHaveTextContent("agents");
  });
});

describe("DiffPanel", () => {
  it("shows a 'no changes' state when files is empty and the fetch is done", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={[]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
  });

  it("still shows the scope control when the current scope has no files", () => {
    const onScopeChange = vi.fn();
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={[]} status="done" error={null} scope="staged" onScopeChange={onScopeChange} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /unstaged/i }));
    expect(onScopeChange).toHaveBeenCalledWith("unstaged");
  });

  it("shows a loading state instead of 'no changes' while the initial fetch is in flight", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(/loading diff/i);
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows a loading state for the idle pre-fetch state too", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="idle" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(/loading diff/i);
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows an error state instead of 'no changes' when the fetch failed", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="error" error="not a git repository" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/loading diff/i)).not.toBeInTheDocument();
  });

  it("shows the error reason and a Retry that refreshes", () => {
    const onRefresh = vi.fn();
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="error" error="not a git repository" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={onRefresh} />);
    expect(screen.getByText("Couldn't load diff — not a git repository")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("keeps showing the error (not the loading state) while a repeat fetch after a failure is in flight", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="loading" error="not a git repository" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} refreshing />);
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/loading diff/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh diff/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
  });

  it("renders the file list and auto-selects the first file's hunks", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getAllByTitle("src/a.rs")[0]).toBeInTheDocument();
    expect(screen.getAllByTitle("src/b.rs")[0]).toBeInTheDocument();
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.getByText("new")).toBeInTheDocument();
  });

  it("keeps showing the existing file list while a background refetch (e.g. scope toggle) is loading", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getAllByTitle("src/a.rs")[0]).toBeInTheDocument();
    expect(screen.queryByText(/loading diff/i)).not.toBeInTheDocument();
  });

  it("selecting a different file shows its hunks", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getAllByTitle("src/b.rs")[0]);
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("shows a 'no hunks (rename only)' state for a rename with no content changes", () => {
    const renameOnly: FileDiff[] = [{ path: "src/renamed.rs", status: "R", staged: false, hunks: [] }];
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={renameOnly} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/no hunks/i)).toBeInTheDocument();
  });

  it("toggling unified/split switches DiffHunkList's layout without refetching", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /unified/i }));
    expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
  });

  it("clicking a scope option calls onScopeChange with that scope", () => {
    const onScopeChange = vi.fn();
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={onScopeChange} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    expect(onScopeChange).toHaveBeenCalledWith("staged");
  });

  it("forwards the selected file's path to DiffHunkList, triggering language-aware highlighting", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    // src/a.rs is a recognized language (rust), so DiffHunkList should have
    // requested the highlighter — proving `selected.path` reached it.
    expect(mockGetHljs).toHaveBeenCalled();
  });

  it("does not trigger highlighting for a file with no recognized language", () => {
    const unknownExt: FileDiff[] = [
      { path: "src/unknown.xyz", status: "M", staged: false, hunks: [{ header: "@@ -1,1 +1,1 @@", lines: [{ origin: "+", content: "x", oldLineno: null, newLineno: 1 }] }] },
    ];
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={unknownExt} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(mockGetHljs).not.toHaveBeenCalled();
  });

  it("shows per-file +/- counts and a total in the Files header", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    // src/a.rs: +1/-1, src/b.rs: +1/-0 → total +2/-1
    const total = screen.getByTestId("diff-total-stat");
    expect(total).toHaveTextContent("+2");
    expect(total).toHaveTextContent("-1");

    // Each row must show its own file's counts, not the aggregate total.
    const rowA = screen.getAllByTitle("src/a.rs")[0].closest("button")!;
    const rowB = screen.getAllByTitle("src/b.rs")[0].closest("button")!;
    expect(rowA).toHaveTextContent("+1");
    expect(rowA).toHaveTextContent("-1");
    expect(rowB).toHaveTextContent("+1");
    expect(rowB.textContent).not.toMatch(/-\d/);
  });

  it("shows no total badge when the diff has no added/removed lines", () => {
    const renameOnly: FileDiff[] = [{ path: "src/renamed.rs", status: "R", staged: false, hunks: [] }];
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={renameOnly} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.queryByTestId("diff-total-stat")).not.toBeInTheDocument();
  });

  it("clicking the refresh button calls onRefresh", () => {
    const onRefresh = vi.fn();
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole("button", { name: /refresh diff/i }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("shows no 'last updated' label until a diff has loaded", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.queryByText(/updated/i)).not.toBeInTheDocument();
  });

  it("shows a 'last updated' label once updatedAt is set", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={Date.now()} onRefresh={vi.fn()} />);
    expect(screen.getByText(/updated/i)).toBeInTheDocument();
  });

  it("disables the refresh button while a manual refresh is in flight", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={Date.now()} onRefresh={vi.fn()} refreshing />);
    expect(screen.getByRole("button", { name: /refresh diff/i })).toBeDisabled();
  });

  it("does not disable the refresh button while status is loading due to a background poll/watcher, not a manual refresh (#408)", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={Date.now()} onRefresh={vi.fn()} refreshing={false} />);
    expect(screen.getByRole("button", { name: /refresh diff/i })).not.toBeDisabled();
  });

  it("keeps the 'last updated' label aging when nothing else re-renders the panel", () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-01T00:00:00Z");
    vi.setSystemTime(now);
    const updatedAt = now.getTime() - 59_000;

    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={updatedAt} onRefresh={vi.fn()} />);
    expect(screen.getByText(/updated just now/i)).toBeInTheDocument();

    vi.setSystemTime(new Date(now.getTime() + 61_000));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(/updated 2m ago/i)).toBeInTheDocument();

    vi.useRealTimers();
  });

  it("ctrl-clicking a file row calls onOpenFile with that file's path instead of selecting it", () => {
    const onOpenFile = vi.fn();
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onOpenFile={onOpenFile} />);
    fireEvent.click(screen.getAllByTitle("src/b.rs")[0], { ctrlKey: true });
    expect(onOpenFile).toHaveBeenCalledWith("src/b.rs");
    expect(screen.queryByText("hi")).not.toBeInTheDocument();
  });

  it("shows an 'Open file' context-menu item on a row that calls onOpenFile with that file's path", async () => {
    const onOpenFile = vi.fn();
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onOpenFile={onOpenFile} />);
    fireEvent.contextMenu(screen.getAllByTitle("src/b.rs")[0]);
    fireEvent.click(await screen.findByText("Open file"));
    expect(onOpenFile).toHaveBeenCalledWith("src/b.rs");
  });

  it("does not offer a context menu or ctrl-click open when onOpenFile is not provided", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.contextMenu(screen.getAllByTitle("src/b.rs")[0]);
    expect(screen.queryByText("Open file")).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTitle("src/b.rs")[0], { ctrlKey: true });
    expect(screen.getByText("hi")).toBeInTheDocument();
  });

  it("applies an external selectRequest by switching to that file's hunks", () => {
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={null} />,
    );
    expect(screen.getByText("old")).toBeInTheDocument();
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={{ path: "src/b.rs", token: 1 }} />,
    );
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("ignores a selectRequest for a path that is not in the current file list", () => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={{ path: "src/missing.rs", token: 1 }} />,
    );
    expect(screen.getByText("old")).toBeInTheDocument();
  });

  it("gives up on an unsatisfiable selectRequest once the fetch triggered by the jump itself settles with no match, so a later unrelated refetch that happens to add a file at that same path can't hijack the selection", () => {
    const selectRequest = { path: "src/missing.rs", token: 1 };
    // Render 1: the request arrives alongside whatever list was already on
    // screen (possibly stale) — this must not be read as the final answer.
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    // Render 2: the fetch the jump itself triggered settles (a genuinely new
    // list, i.e. new array identity) and still has no match — this is the
    // decisive point where the request should be given up on.
    const afterJumpFetch: FileDiff[] = [...files];
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={afterJumpFetch} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    fireEvent.click(screen.getAllByTitle("src/b.rs")[0]);
    expect(screen.getByText("hi")).toBeInTheDocument();

    // Render 3: much later, an unrelated refetch happens to add a file at
    // that same path — the already-given-up request must not resurrect.
    const withMissingNowPresent: FileDiff[] = [
      ...files,
      { path: "src/missing.rs", status: "M", staged: false, hunks: [{ header: "@@", lines: [{ origin: "+", content: "MISSING", oldLineno: null, newLineno: 1 }] }] },
    ];
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={withMissingNowPresent} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );

    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("MISSING")).not.toBeInTheDocument();
  });

  it("still applies a selectRequest even when the list on screen when the request arrives is stale (a different scope), once the jump's own fetch lands the match", () => {
    const staleList: FileDiff[] = [
      { path: "src/staged.rs", status: "M", staged: false, hunks: [{ header: "@@", lines: [{ origin: "+", content: "STALE", oldLineno: null, newLineno: 1 }] }] },
    ];
    const freshList: FileDiff[] = [
      ...staleList,
      { path: "src/target.rs", status: "M", staged: false, hunks: [{ header: "@@", lines: [{ origin: "+", content: "TARGET", oldLineno: null, newLineno: 1 }] }] },
    ];
    const selectRequest = { path: "src/target.rs", token: 1 };
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={staleList} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={freshList} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    expect(screen.getByText("TARGET")).toBeInTheDocument();
  });

  it("does not swallow a new workspace's jump that reuses a token number a prior (since-cleared) request had already given up on", () => {
    const requestA = { path: "src/missing.rs", token: 1 };
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={requestA} />,
    );
    // requestA's own fetch settles (a genuinely new list) without a match — it is given up on here.
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[...files]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={requestA} />,
    );
    // The workspace switches away before a new request arrives; the parent retracts requestA.
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={null} />,
    );

    // The new workspace's own jump reuses token 1 (its own counter restarts) — without the
    // reset-on-retraction, this would be swallowed by requestA's already-resolved token.
    const requestB = { path: "src/b.rs", token: 1 };
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={requestB} />,
    );

    expect(screen.getByText("hi")).toBeInTheDocument();
  });

  it("still applies a jump made while the previous fetch was in an error state, once the jump's own fetch succeeds", () => {
    const selectRequest = { path: "src/b.rs", token: 1 };
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="error" error="boom" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    // The jump's own fetch is now in flight...
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="loading" error="boom" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    // ...and lands successfully.
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    expect(screen.getByText("hi")).toBeInTheDocument();
  });

  it("gives up on a request whose own fetch errors out, so a much later unrelated refetch can't hijack the selection", () => {
    const selectRequest = { path: "src/missing.rs", token: 1 };
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    // The jump's own fetch goes in flight then errors out.
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="error" error="boom" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();

    // Much later, an unrelated successful refetch happens to include the missing path.
    const withMissingNowPresent: FileDiff[] = [
      ...files,
      { path: "src/missing.rs", status: "M", staged: false, hunks: [{ header: "@@", lines: [{ origin: "+", content: "MISSING", oldLineno: null, newLineno: 1 }] }] },
    ];
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={withMissingNowPresent} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    // Default selection (the first file) shows, not a jump to the once-missing, now-present path.
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.queryByText("MISSING")).not.toBeInTheDocument();
  });

  it("gives up on a request whose own fetch finds nothing new, which keeps the same list", () => {
    const props = { workspaceId: "ws-1", rootKey: "root-a", error: null, scope: "all" as const, onScopeChange: vi.fn(), updatedAt: null, onRefresh: vi.fn(), selectRequest: { path: "src/missing.rs", token: 1 } };
    const { rerender } = renderWithTooltip(<DiffPanel {...props} files={files} status="done" />);
    rerender(<DiffPanel {...props} files={files} status="loading" />);
    rerender(<DiffPanel {...props} files={files} status="done" />);

    const missing: FileDiff = { path: "src/missing.rs", status: "M", staged: false, hunks: [{ header: "@@", lines: [{ origin: "+", content: "MISSING", oldLineno: null, newLineno: 1 }] }] };
    rerender(<DiffPanel {...props} files={[...files, missing]} status="done" />);
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.queryByText("MISSING")).not.toBeInTheDocument();
  });

  it("still applies a selectRequest once the diff data arrives, even though it was set before the data loaded (same token throughout)", () => {
    // Regression: the caller sets activeTab="diff" and the selectRequest in the
    // same tick, but the diff fetch for a workspace's first visit to the tab is
    // still in flight — files is null a moment before it resolves. The request
    // must not be dropped just because `list` was empty when the token first appeared.
    const selectRequest = { path: "src/b.rs", token: 1 };
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("does not re-apply an already-applied selectRequest on an unrelated re-render (fire-once per token)", () => {
    const selectRequest = { path: "src/b.rs", token: 1 };
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    fireEvent.click(screen.getAllByTitle("src/a.rs")[0]);
    expect(screen.getByText("old")).toBeInTheDocument();

    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={Date.now()} onRefresh={vi.fn()} selectRequest={selectRequest} />,
    );
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.queryByText("hi")).not.toBeInTheDocument();
  });

  it("keeps split available and honors the user's layout choice when the content area is wide enough", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    reportContentWidth(900);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /split/i })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("forces unified layout and disables the split option when the content area is too narrow", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);

    reportContentWidth(500);
    expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
    expect(screen.queryByTestId("diff-split-row")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /split/i })).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.queryByTestId("diff-split-row")).not.toBeInTheDocument();
  });

  it("re-enables split once the content area widens back past the threshold", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    reportContentWidth(500);
    expect(screen.getByRole("button", { name: /split/i })).toHaveAttribute("aria-disabled", "true");

    reportContentWidth(900);
    expect(screen.getByRole("button", { name: /split/i })).not.toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
  });

  it("does not treat a reported width of 0 (e.g. a backgrounded tab) as too narrow for split", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    reportContentWidth(0);
    expect(screen.getByRole("button", { name: /split/i })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("still measures the content area when the panel first mounts in the loading state (the real app's mount order)", () => {
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />,
    );
    rerender(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />,
    );

    reportContentWidth(500);
    expect(screen.getByRole("button", { name: /split/i })).toHaveAttribute("aria-disabled", "true");
  });

  it("grows the file list with the panel until it is resized, between 180px and half the panel", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    const fileList = screen.getByTestId("diff-file-list");
    reportContentWidth(1390);
    expect(fileList.style.width).toBe("420px");
    reportContentWidth(800);
    expect(fileList.style.width).toBe("360px");

    const handle = screen.getByRole("separator");
    const drag = (delta: number) => {
      fireEvent.mouseDown(handle, { clientX: 0 });
      fireEvent.mouseMove(window, { clientX: delta });
      fireEvent.mouseUp(window);
    };
    drag(300);
    expect(fileList.style.width).toBe("400px");
    drag(-600);
    expect(fileList.style.width).toBe("180px");
  });

  it("does not render a commit box when onCommit is not provided", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /^commit$/i })).not.toBeInTheDocument();
  });

  it("renders a disabled commit box when there are no staged changes", () => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} hasStagedChanges={false} />,
    );
    expect(screen.getByPlaceholderText(/stage changes to commit/i)).toBeDisabled();
  });

  it("enables the commit box's summary field when there are staged changes", () => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} hasStagedChanges />,
    );
    expect(screen.getByLabelText("Commit summary")).not.toBeDisabled();
  });

  it("clears the commit box's draft when rootKey changes (e.g. a workspace switch)", () => {
    const { rerender } = renderWithTooltip(
      <DiffPanel workspaceId="ws-1" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} hasStagedChanges rootKey="root-a" />,
    );
    fireEvent.change(screen.getByLabelText("Commit summary"), { target: { value: "Fix bug in A" } });
    expect(screen.getByLabelText("Commit summary")).toHaveValue("Fix bug in A");

    rerender(
      <DiffPanel workspaceId="ws-1" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} hasStagedChanges rootKey="root-b" />,
    );
    expect(screen.getByLabelText("Commit summary")).toHaveValue("");
  });

  it("hides the commit box when there are no changes and nothing staged", () => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} hasStagedChanges={false} />,
    );
    expect(screen.queryByPlaceholderText(/stage changes to commit/i)).not.toBeInTheDocument();
  });

  it("keeps the commit box when the current scope is empty but staged changes exist", () => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[]} status="done" error={null} scope="unstaged" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} hasStagedChanges />,
    );
    expect(screen.getByLabelText("Commit summary")).toBeInTheDocument();
  });

  it("keeps the commit bar on a clean tree while there are commits to push", () => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} unpushed={2} onPush={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "Push 2 commits" })).toBeInTheDocument();
  });

  it.each([
    ["is loading", { status: "loading" as const, error: null }],
    ["cannot be read", { status: "error" as const, error: "no repo" }],
  ])("offers no push while the diff %s", (_case, state) => {
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={null} {...state} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onCommit={vi.fn()} unpushed={2} onPush={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: /^push/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing staged to commit.")).not.toBeInTheDocument();
  });

  it("offers no control on a hunk, and names the file on screen", () => {
    renderWithTooltip(<DiffPanel workspaceId="ws-1" rootKey="root-a" files={[files[0]]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /hunk/i })).not.toBeInTheDocument();
    expect(screen.getAllByTitle("src/a.rs")).toHaveLength(2);
  });

  describe("stage all / unstage all", () => {
    const mixed: FileDiff[] = [files[0], { ...files[1], staged: true }];

    it("calls onStageAll and onUnstageAll from the file list header", () => {
      const onStageAll = vi.fn();
      const onUnstageAll = vi.fn();
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={mixed} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onStageAll={onStageAll} onUnstageAll={onUnstageAll} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Stage all" }));
      fireEvent.click(screen.getByRole("button", { name: "Unstage all" }));
      expect(onStageAll).toHaveBeenCalledTimes(1);
      expect(onUnstageAll).toHaveBeenCalledTimes(1);
    });

    it("hides Stage all in the staged scope", () => {
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={mixed.map((f) => ({ ...f, staged: true }))} status="done" error={null} scope="staged" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onStageAll={vi.fn()} onUnstageAll={vi.fn()} />,
      );
      expect(screen.queryByRole("button", { name: "Stage all" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unstage all" })).toBeInTheDocument();
    });

    it("hides Unstage all when nothing listed is staged", () => {
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="unstaged" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onStageAll={vi.fn()} onUnstageAll={vi.fn()} />,
      );
      expect(screen.getByRole("button", { name: "Stage all" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Unstage all" })).not.toBeInTheDocument();
    });

    it("hides Stage all in the 'all' scope when every listed file is already staged", () => {
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={mixed.map((f) => ({ ...f, staged: true }))} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onStageAll={vi.fn()} onUnstageAll={vi.fn()} />,
      );
      expect(screen.queryByRole("button", { name: "Stage all" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unstage all" })).toBeInTheDocument();
    });
  });

  describe("partly staged files", () => {
    const partly: FileDiff[] = [{ ...files[0], staged: true, partlyStaged: true }];
    const renderScope = (scope: "all" | "staged" | "unstaged") =>
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={partly.map((f) => ({ ...f, staged: scope !== "unstaged" }))} status="done" error={null} scope={scope} onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onToggleStage={vi.fn()} onStageAll={vi.fn()} onUnstageAll={vi.fn()} onCommit={vi.fn()} hasStagedChanges />,
      );
    const names = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));

    it.each([
      ["all", ["Stage all", "Unstage all", `Stage the rest of ${files[0].path}`], []],
      ["staged", ["Unstage all", `Unstage ${files[0].path}`], ["Stage all"]],
      ["unstaged", ["Stage all", `Stage the rest of ${files[0].path}`], ["Unstage all"]],
    ] as const)("offers matching per-file and bulk actions in the '%s' scope, and warns beside Commit", (scope, offered, hidden) => {
      renderScope(scope);
      expect(names()).toEqual(expect.arrayContaining([...offered]));
      for (const name of hidden) expect(names()).not.toContain(name);
      expect(screen.getByRole("button", { name: /^(Stage the rest of|Unstage) src\// })).toHaveAccessibleDescription("Partly staged");
      expect(screen.getByText(`${files[0].path} also has unstaged changes, which this commit leaves out.`)).toBeInTheDocument();
    });
  });

  describe("review ergonomics", () => {
    const renderPanel = (overrides: AllScopeOverrides = {}) =>
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} {...overrides} />,
      );

    it("marks a file as reviewed, updates the count, and can unmark it", () => {
      renderPanel();
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 2 reviewed");
      expect(screen.queryByRole("button", { name: "Mark src/a.rs unreviewed" })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Mark src/a.rs reviewed" }));
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 2 reviewed");
      expect(screen.getByRole("button", { name: "Mark src/a.rs unreviewed" })).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Mark src/a.rs unreviewed" }));
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 2 reviewed");
    });

    it("offers to finish a linked worktree only", () => {
      const onFinishWorktree = vi.fn();
      const { unmount } = renderPanel();
      expect(screen.queryByRole("button", { name: "Finish this worktree" })).not.toBeInTheDocument();
      unmount();
      renderPanel({ onFinishWorktree });
      fireEvent.click(screen.getByRole("button", { name: "Finish this worktree" }));
      expect(onFinishWorktree).toHaveBeenCalledTimes(1);
    });

    it("marking a file reviewed does not change the selected file", () => {
      renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Mark src/b.rs reviewed" }));
      expect(screen.getByText("old")).toBeInTheDocument();
      expect(screen.queryByText("hi")).not.toBeInTheDocument();
    });

    it("resets reviewed marks when the root key changes (e.g. a workspace switch)", () => {
      const { rerender } = renderPanel({ rootKey: "root-a" });
      fireEvent.click(screen.getByRole("button", { name: "Mark src/a.rs reviewed" }));
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 2 reviewed");

      rerender(
        <DiffPanel workspaceId="ws-1" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} rootKey="root-b" />,
      );
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 2 reviewed");
    });

    it("drops the reviewed mark for a file that leaves the list", () => {
      const { rerender } = renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Mark src/a.rs reviewed" }));
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 2 reviewed");

      rerender(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[files[1]]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />,
      );
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 1 reviewed");
    });

    it("drops the reviewed mark when the file's code changes, but not when it is only staged", () => {
      const { rerender } = renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Mark src/b.rs reviewed" }));
      const withB = (b: FileDiff) => (
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[files[0], b]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />
      );
      rerender(withB({ ...files[1], staged: true }));
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 2 reviewed");

      rerender(withB({ ...files[1], hunks: [{ header: "@@ -0,0 +1,1 @@", lines: [{ origin: "+", content: "edited", oldLineno: null, newLineno: 1 }] }] }));
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 2 reviewed");
      expect(screen.getByRole("button", { name: "Mark src/b.rs reviewed" })).toBeInTheDocument();
    });

    it("says that a file is shown in part, and offers no reviewed mark for it", () => {
      const cut: FileDiff = { ...files[1], path: "big.txt", status: "?", truncatedFrom: 9000 };
      renderPanel({ files: [cut, files[0]] });
      expect(screen.getByText(/^Only the first 256 KB of this new file is shown\./)).toBeInTheDocument();
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 1 reviewed");
      expect(screen.queryByRole("button", { name: /Mark big.txt/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getAllByTitle("src/a.rs")[0]);
      expect(screen.queryByText(/^Only the first/)).not.toBeInTheDocument();
    });

    it("never shows the lines of a file too large to count as its total", () => {
      const cut: FileDiff = { ...files[1], path: "big.txt", status: "?", truncatedFrom: 4000, truncatedFromAtLeast: true };
      renderPanel({ files: [cut, files[1]] });
      expect(screen.getByText("+4000 or more")).toBeInTheDocument();
      expect(screen.getByTestId("diff-total-stat")).toHaveTextContent("+4001 or more");
      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
      expect(mockCopyText).toHaveBeenCalledWith(expect.stringMatching(/2 files, \+4001 or more -0[^]*big\.txt \+4000 or more -0/));
      reportContentWidth(400);
      expect(screen.getByRole("option", { name: "big.txt (+4000 or more −0)" })).toBeInTheDocument();
    });

    it("offers no reviewed mark for a file without text hunks, and ignores a saved one", () => {
      const image: FileDiff = { path: "logo.png", status: "M", staged: false, hunks: [] };
      useDiffReviews.setState({
        reviews: { "ws-1": { "root-a": { notes: "", comments: [], reviewed: { "logo.png": "0:ztntfp" } } } },
      });
      renderPanel({ files: [image, files[1]] });
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 1 reviewed");
      expect(screen.queryByRole("button", { name: /Mark logo.png/ })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Mark src/b.rs reviewed" })).toBeInTheDocument();
      expect(screen.getByText(/can't be marked as reviewed/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Mark src/b.rs reviewed" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
      expect(mockCopyText).toHaveBeenCalledWith(expect.stringContaining("2 files, +1 -0, 1 of 1 reviewed"));
      reportContentWidth(400);
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 1 reviewed");
      expect(screen.queryByRole("button", { name: "Mark reviewed" })).not.toBeInTheDocument();
    });

    it("moves the selection with j / ArrowDown and wraps past the end", () => {
      renderPanel();
      const listEl = screen.getByTestId("diff-file-items");
      expect(screen.getByText("old")).toBeInTheDocument();

      fireEvent.keyDown(listEl, { key: "j" });
      expect(screen.getByText("hi")).toBeInTheDocument();

      fireEvent.keyDown(listEl, { key: "ArrowDown" });
      expect(screen.getByText("old")).toBeInTheDocument();
    });

    it("moves the selection with k / ArrowUp and wraps past the start", () => {
      renderPanel();
      const listEl = screen.getByTestId("diff-file-items");

      fireEvent.keyDown(listEl, { key: "k" });
      expect(screen.getByText("hi")).toBeInTheDocument();

      fireEvent.keyDown(listEl, { key: "ArrowUp" });
      expect(screen.getByText("old")).toBeInTheDocument();
    });

    it("ignores keyboard events modified by ctrl/meta/alt", () => {
      renderPanel();
      const listEl = screen.getByTestId("diff-file-items");
      fireEvent.keyDown(listEl, { key: "j", ctrlKey: true });
      fireEvent.keyDown(listEl, { key: "j", metaKey: true });
      fireEvent.keyDown(listEl, { key: "j", altKey: true });
      expect(screen.getByText("old")).toBeInTheDocument();
      expect(screen.queryByText("hi")).not.toBeInTheDocument();
    });

    it("copies a plain-text review brief with scope, files, and totals", () => {
      renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Mark src/b.rs reviewed" }));
      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));

      expect(mockCopyText).toHaveBeenCalledWith(
        [
          "Review brief (scope: all)",
          "2 files, +2 -1, 1 of 2 reviewed",
          "",
          "M src/a.rs +1 -1",
          "A src/b.rs +1 -0 [reviewed]",
        ].join("\n"),
      );
      expect(mockToastSuccess).toHaveBeenCalledWith("Review brief copied");
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it("sends the review brief to the named agent and marks it as sent until the notes change", async () => {
      const onSendReview = vi.fn().mockResolvedValue(undefined);
      renderPanel({ onSendReview, reviewTarget: "#02" });
      fireEvent.click(screen.getByRole("button", { name: "Send notes to #02" }));
      expect(onSendReview).toHaveBeenCalledWith(expect.stringContaining("Please review these changes before continuing"));
      expect(onSendReview).toHaveBeenCalledWith(expect.stringContaining("Review brief (scope: all)"));
      expect(await screen.findByText("Sent to #02")).toBeInTheDocument();
      expect(mockToastSuccess).toHaveBeenCalledWith("Review notes inserted into #02");

      fireEvent.click(screen.getByRole("button", { name: "Notes" }));
      fireEvent.change(screen.getByLabelText("Review notes"), { target: { value: "One more thing." } });
      expect(screen.queryByText("Sent to #02")).not.toBeInTheDocument();
    });

    it("does not mark the notes as sent when the write fails", async () => {
      const onSendReview = vi.fn().mockRejectedValue("no pty session: s1:0");
      renderPanel({ onSendReview, reviewTarget: "#02" });
      fireEvent.click(screen.getByRole("button", { name: "Send notes to #02" }));
      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("no pty session: s1:0"));
      expect(screen.queryByText("Sent to #02")).not.toBeInTheDocument();
      expect(mockToastSuccess).not.toHaveBeenCalled();
    });

    it("disables sending when no agent session is running", () => {
      const onSendReview = vi.fn();
      renderPanel({ onSendReview, reviewTarget: null });
      const button = screen.getByRole("button", { name: "No agent to send notes to" });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(onSendReview).not.toHaveBeenCalled();
    });

    it("includes review notes in the copied and sent brief", () => {
      const onSendReview = vi.fn().mockResolvedValue(undefined);
      renderPanel({ onSendReview, reviewTarget: "#02" });
      fireEvent.click(screen.getByRole("button", { name: /Notes/ }));
      fireEvent.change(screen.getByLabelText("Review notes"), { target: { value: "Guard inflight before resolving." } });
      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
      expect(mockCopyText).toHaveBeenLastCalledWith(expect.stringContaining("Notes:\nGuard inflight before resolving."));
      fireEvent.click(screen.getByRole("button", { name: "Send notes to #02" }));
      expect(onSendReview).toHaveBeenLastCalledWith(expect.stringContaining("Guard inflight before resolving."));
    });

    it("keeps the notes field disabled until the saved notes are read", () => {
      useDiffReviews.setState({ loaded: false });
      renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Notes" }));
      expect(screen.getByLabelText("Review notes")).toBeDisabled();
      act(() => useDiffReviews.setState({ loaded: true }));
      expect(screen.getByLabelText("Review notes")).toBeEnabled();
    });

    it("hides the copy brief control when there are no files", () => {
      renderPanel({ files: [] });
      expect(screen.queryByRole("button", { name: "Copy review brief" })).not.toBeInTheDocument();
    });
  });

  describe("line comments", () => {
    const panel = (overrides: AllScopeOverrides = {}) => (
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} {...overrides} />
    );
    const renderPanel = (overrides: AllScopeOverrides = {}) => renderWithTooltip(panel(overrides));

    const guardFile = (added: string[]): FileDiff[] => [
      {
        path: "src/a.rs",
        status: "M",
        staged: false,
        hunks: [{ header: "@@", lines: added.map((content, i) => ({ origin: "+", content, oldLineno: null, newLineno: i + 1 })) }],
      },
    ];

    const addComment = (text: string, line = 1) => {
      fireEvent.click(screen.getByRole("button", { name: `Comment on line ${line}` }));
      fireEvent.change(screen.getByRole("textbox", { name: `Comment on line ${line}` }), { target: { value: text } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };

    it("opens an inline input anchored to the clicked line", () => {
      renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Comment on line 1" }));
      expect(screen.getByText("Line 1 · src/a.rs")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Comment on line 1" })).toBeInTheDocument();
    });

    it("saves a comment, shows the count, and includes it in the copied brief", () => {
      renderPanel();
      addComment("Check the guard clause.");

      expect(screen.getByTestId("diff-comment-count")).toHaveTextContent("1 comment");
      expect(screen.queryByRole("textbox", { name: /comment on line/i })).not.toBeInTheDocument();
      expect(screen.getByText("Check the guard clause.")).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
      expect(mockCopyText).toHaveBeenLastCalledWith(
        expect.stringContaining("Comments:\nL1 src/a.rs: Check the guard clause."),
      );
    });

    it("does not add a comment when cancelled", () => {
      renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Comment on line 1" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Comment on line 1" }), { target: { value: "Never mind" } });
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(screen.queryByTestId("diff-comment-count")).not.toBeInTheDocument();
      expect(screen.queryByText("Never mind")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
      expect(mockCopyText).toHaveBeenLastCalledWith(expect.not.stringContaining("Comments:"));
    });

    it("removes a comment", () => {
      renderPanel();
      addComment("Remove me.");

      fireEvent.click(screen.getByRole("button", { name: "Remove comment on line 1 in src/a.rs" }));
      expect(screen.queryByTestId("diff-comment-count")).not.toBeInTheDocument();
      expect(screen.queryByText("Remove me.")).not.toBeInTheDocument();
    });

    it("does not bring back a comment that was added and removed before the saved ones were read", async () => {
      useDiffReviews.setState({ loaded: false });
      renderPanel();
      addComment("Never mind.");
      expect(screen.queryByText(/moved from/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Remove comment on line 1 in src/a.rs" }));
      await act(() => useDiffReviews.getState().load());
      expect(useDiffReviews.getState().loaded).toBe(true);
      expect(screen.queryByText("Never mind.")).not.toBeInTheDocument();
    });

    it("resets comments when the root key changes (e.g. a workspace switch)", () => {
      const { rerender } = renderPanel({ rootKey: "root-a" });
      addComment("Belongs to workspace A.");
      expect(screen.getByTestId("diff-comment-count")).toHaveTextContent("1 comment");

      rerender(
        <DiffPanel workspaceId="ws-1" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} rootKey="root-b" />,
      );
      expect(screen.queryByTestId("diff-comment-count")).not.toBeInTheDocument();
    });

    it("keeps a comment on its code when the lines above it move", () => {
      const { rerender } = renderPanel({ files: guardFile(["a", "guard()", "b"]) });
      addComment("Check the guard.", 2);
      rerender(panel({ files: guardFile(["new top", "a", "guard()", "b"]) }));

      expect(screen.getByText("Check the guard.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove comment on line 3 in src/a.rs" })).toBeInTheDocument();
      expect(screen.getByTestId("diff-comment-count-3")).toHaveTextContent("1");
      expect(screen.getByText("moved from line 2")).toBeInTheDocument();
      expect(screen.queryByText(/code changed/)).not.toBeInTheDocument();
    });

    it("says so when the commented code changed, in the list and in the brief", () => {
      const { rerender } = renderPanel({ files: guardFile(["a", "guard()", "b"]) });
      addComment("Check the guard.", 2);
      rerender(panel({ files: guardFile(["a", "check()", "b"]) }));

      expect(screen.getByText("Check the guard.")).toBeInTheDocument();
      expect(screen.getByText("code changed or committed")).toBeInTheDocument();
      expect(screen.queryByTestId("diff-comment-count-2")).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
      expect(mockCopyText).toHaveBeenLastCalledWith(
        expect.stringContaining("L2 src/a.rs (code changed or committed): Check the guard."),
      );
    });

    it("keeps a comment whose file leaves the list, and says why it has no line", () => {
      const { rerender } = renderPanel();
      addComment("Only in a.rs.");
      rerender(panel({ files: [files[1]] }));
      expect(screen.getByText("Only in a.rs.")).toBeInTheDocument();
      expect(screen.getByText("code changed or committed")).toBeInTheDocument();
    });

    it("makes no claim about the code while no diff is loaded", () => {
      const { rerender } = renderPanel();
      addComment("Wait for it.");
      rerender(panel({ files: null, status: "loading" }));
      expect(screen.getByText("Wait for it.")).toBeInTheDocument();
      expect(screen.queryByText(/code changed/)).not.toBeInTheDocument();
    });

    it("ties a comment to the line that was clicked, even if the file changes before it is saved", () => {
      const { rerender } = renderPanel({ files: guardFile(["a", "guard()", "b"]) });
      fireEvent.click(screen.getByRole("button", { name: "Comment on line 2" }));
      rerender(panel({ files: guardFile(["new top", "a", "guard()", "b"]) }));
      fireEvent.change(screen.getByRole("textbox", { name: "Comment on line 2" }), { target: { value: "This one." } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(screen.getByRole("button", { name: "Remove comment on line 3 in src/a.rs" })).toBeInTheDocument();
    });

    it("drops an open draft when only the workspace changes", () => {
      const { rerender } = renderPanel();
      fireEvent.click(screen.getByRole("button", { name: "Comment on line 1" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Comment on line 1" }), { target: { value: "For ws-1" } });
      rerender(panel({ workspaceId: "ws-2" }));
      expect(screen.queryByRole("textbox", { name: "Comment on line 1" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Comment on line 1" }));
      expect(screen.getByRole("textbox", { name: "Comment on line 1" })).toHaveValue("");
    });

    it("clears the line comments but keeps the notes and reviewed marks", () => {
      renderPanel();
      addComment("Clear me.");
      fireEvent.click(screen.getByRole("button", { name: "Mark src/a.rs reviewed" }));
      fireEvent.click(screen.getByRole("button", { name: "Notes" }));
      fireEvent.change(screen.getByLabelText("Review notes"), { target: { value: "Keep me." } });

      fireEvent.click(screen.getByRole("button", { name: "Clear comments" }));
      expect(screen.queryByText("Clear me.")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Review notes")).toHaveValue("Keep me.");
      expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 2 reviewed");
    });

    it("brings comments and notes back when the panel mounts again", () => {
      const { unmount } = renderPanel();
      addComment("Still here.");
      fireEvent.click(screen.getByRole("button", { name: "Notes" }));
      fireEvent.change(screen.getByLabelText("Review notes"), { target: { value: "Overall fine." } });
      unmount();

      renderPanel();
      expect(screen.getByText("Still here.")).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: /Notes/ }));
      expect(screen.getByLabelText("Review notes")).toHaveValue("Overall fine.");
    });

    it("keeps each workspace's comments apart, even on the same folder", () => {
      const { rerender } = renderPanel({ rootKey: "root-a" });
      addComment("Belongs to ws-1.");
      rerender(panel({ rootKey: "root-a", workspaceId: "ws-2" }));
      expect(screen.queryByText("Belongs to ws-1.")).not.toBeInTheDocument();
      rerender(panel({ rootKey: "root-a" }));
      expect(screen.getByText("Belongs to ws-1.")).toBeInTheDocument();
    });

    it("includes comments in the sent brief", () => {
      const onSendReview = vi.fn().mockResolvedValue(undefined);
      renderPanel({ onSendReview, reviewTarget: "#02" });
      addComment("Send this to the agent.");

      fireEvent.click(screen.getByRole("button", { name: "Send notes to #02" }));
      expect(onSendReview).toHaveBeenLastCalledWith(
        expect.stringContaining("L1 src/a.rs: Send this to the agent."),
      );
    });
  });

  describe("discard", () => {
    it("asks for confirmation before calling onDiscard", async () => {
      const onDiscard = vi.fn();
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onDiscard={onDiscard} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Discard changes to src/a.rs" }));
      expect(await screen.findByText("Discard changes to src/a.rs?")).toBeInTheDocument();
      expect(onDiscard).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Discard" }));
      await vi.waitFor(() => expect(onDiscard).toHaveBeenCalledWith(files[0]));
    });

    it("does not discard when the confirmation is cancelled", async () => {
      const onDiscard = vi.fn();
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onDiscard={onDiscard} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Discard changes to src/a.rs" }));
      fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
      await act(async () => {});
      expect(onDiscard).not.toHaveBeenCalled();
    });

    it("warns that discarding a file not in the last commit deletes it", async () => {
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onDiscard={vi.fn()} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Discard changes to src/b.rs" }));
      expect(await screen.findByText(/discarding deletes it/i)).toBeInTheDocument();
    });

    it("offers no discard for a rename", () => {
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={[{ path: "src/new.rs", status: "R", staged: true, hunks: [] }]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onDiscard={vi.fn()} />,
      );
      expect(screen.queryByRole("button", { name: /discard changes/i })).not.toBeInTheDocument();
    });
  });

  describe("review mode", () => {
    it("renders a Review toggle that enters review mode", () => {
      const onToggleReview = vi.fn();
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} onToggleReview={onToggleReview} />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Review" }));
      expect(onToggleReview).toHaveBeenCalledTimes(1);
    });

    it("shows Exit review and the Review title while review mode is active", () => {
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} reviewMode onToggleReview={vi.fn()} />,
      );
      expect(screen.getByText("Review")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Exit review" })).toHaveAttribute("aria-pressed", "true");
    });
  });

  it("names the way back to the panes, with its key, while it covers them", () => {
    const onToggleReview = vi.fn();
    renderWithTooltip(
      <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} reviewMode coversPanes onToggleReview={onToggleReview} />,
    );
    expect(screen.getByText("Esc")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to panes" }));
    expect(onToggleReview).toHaveBeenCalledTimes(1);
  });

  describe("narrow vs wide layout", () => {
    const renderPanel = (overrides: AllScopeOverrides = {}) =>
      renderWithTooltip(
        <DiffPanel workspaceId="ws-1" rootKey="root-a" files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} {...overrides} />,
      );

    it("shows the file list and no file select when the diff is wide", () => {
      renderPanel();
      reportContentWidth(900);
      expect(screen.getByTestId("diff-file-list")).toBeInTheDocument();
      expect(screen.queryByLabelText(/select diff file/i)).not.toBeInTheDocument();
    });

    it("hides the file list behind a Files (n) select when the diff is narrow", () => {
      renderPanel();
      reportContentWidth(500);

      expect(screen.queryByTestId("diff-file-list")).not.toBeInTheDocument();
      expect(screen.getByText("Files (2)")).toBeInTheDocument();
      const select = screen.getByLabelText("Select diff file (2 files)");
      expect(select).toHaveValue("src/a.rs");
      expect(screen.getByText("a.rs · src (+1 −1)")).toBeInTheDocument();
      expect(screen.getByText("b.rs · src (+1 −0)")).toBeInTheDocument();
    });

    it("switches files from the narrow select", () => {
      renderPanel();
      reportContentWidth(500);

      fireEvent.change(screen.getByLabelText("Select diff file (2 files)"), { target: { value: "src/b.rs" } });
      expect(screen.getByText("hi")).toBeInTheDocument();
      expect(screen.queryByText("old")).not.toBeInTheDocument();
    });

    it("forces unified rendering and disables split below 700px even while narrow", () => {
      renderPanel();
      reportContentWidth(500);
      expect(screen.getByRole("button", { name: /split/i })).toHaveAttribute("aria-disabled", "true");
      fireEvent.click(screen.getByRole("button", { name: /split/i }));
      expect(screen.queryByTestId("diff-split-row")).not.toBeInTheDocument();
      expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
    });

    it("spells out the selected file's stage state in narrow mode", () => {
      renderPanel({ files: [{ ...files[0], staged: true, partlyStaged: true }], onToggleStage: vi.fn() });
      reportContentWidth(500);

      expect(screen.getByText("Partly staged")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Stage the rest" })).toBeInTheDocument();
    });

    it("keeps the selected file's stage, review and open actions in narrow mode", () => {
      const onToggleStage = vi.fn();
      const onOpenFile = vi.fn();
      renderPanel({ onToggleStage, onOpenFile });
      reportContentWidth(500);

      fireEvent.click(screen.getByRole("button", { name: "Stage" }));
      fireEvent.click(screen.getByRole("button", { name: "Mark reviewed" }));
      fireEvent.click(screen.getByRole("button", { name: "Open file" }));

      expect(onToggleStage).toHaveBeenCalledWith(files[0]);
      expect(screen.getByRole("button", { name: "Reviewed" })).toHaveAttribute("aria-pressed", "true");
      expect(onOpenFile).toHaveBeenCalledWith("src/a.rs");
    });
  });
});

describe("Branch scope", () => {
  const branchBase = { branch: "feat/a", base: "origin/main", commit: "a".repeat(40), commits: 3 };
  const actions = {
    onToggleStage: vi.fn(),
    onStageAll: vi.fn(),
    onUnstageAll: vi.fn(),
    onDiscard: vi.fn(),
    onCommit: vi.fn(),
    onPush: vi.fn(),
  };
  const branchPanel = (props: Partial<React.ComponentProps<typeof DiffPanel>> = {}, base: Partial<typeof branchBase> | { base: null } = {}) => (
    <DiffPanel
      workspaceId="ws-1"
      rootKey="/own:"
      files={files}
      status="done"
      error={null}
      scope="branch"
      onScopeChange={vi.fn()}
      updatedAt={null}
      onRefresh={vi.fn()}
      hasStagedChanges
      branchReview={{ folder: "/own", base: { ...branchBase, ...base }, uncommitted: new Set(["src/b.rs"]), onBaseChosen: vi.fn() }}
      {...actions}
      {...props}
    />
  );
  const status = () => screen.getAllByRole("status").map((el) => el.textContent);

  it("names the branch, its base and what is not committed, and marks that file", () => {
    renderWithTooltip(branchPanel());
    expect(screen.getByText(/^Everything on/)).toHaveTextContent("Everything on feat/a since it left");
    expect(screen.getByRole("button", { name: "Base: origin/main" })).toBeEnabled();
    expect(status()).toContain("3 commits, 1 file not committed");
    expect(screen.getAllByText("not committed")).toHaveLength(1);
    expect(screen.getByText("not committed").closest("button")).toHaveTextContent("b.rs");
  });

  it("counts no file as committed while the status is not known", () => {
    renderWithTooltip(branchPanel({ branchReview: { folder: "/own", base: branchBase, uncommitted: null, onBaseChosen: vi.fn() } }));
    expect(status()).toContain("3 commits, uncommitted files not known");
  });

  it.each([900, 400])("offers no staging, discarding or committing, at a width of %i", (width) => {
    renderWithTooltip(branchPanel());
    reportContentWidth(width);
    expect(screen.queryByRole("button", { name: /^(stage|unstage|discard|commit)\b/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Commit summary")).not.toBeInTheDocument();
    expect(screen.getByText("To stage or commit, switch to All.")).toBeInTheDocument();
    fireEvent.contextMenu(screen.getAllByTitle("src/a.rs")[0]);
    expect(screen.queryByText("Discard changes")).not.toBeInTheDocument();
  });

  it("says in a narrow panel whether the file is committed", () => {
    renderWithTooltip(branchPanel());
    reportContentWidth(400);
    expect(screen.getByText("Committed")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Select diff file/), { target: { value: "src/b.rs" } });
    expect(screen.getByText("Not committed")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /b\.rs.*not committed/ })).toBeInTheDocument();
  });

  it("still offers to push", () => {
    renderWithTooltip(branchPanel({ unpushed: 3 }));
    expect(screen.getByRole("button", { name: "Push 3 commits" })).toBeInTheDocument();
  });

  it("asks for a base when none is known, and never says that nothing changed", () => {
    renderWithTooltip(branchPanel({ files: null }, { base: null }));
    expect(screen.getByText("Choose the branch this work started from.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a base" })).toBeEnabled();
    expect(screen.queryByText("No changes.")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Everything on/)).not.toBeInTheDocument();
  });

  it("says that no commit is shared, next to the base to change", () => {
    renderWithTooltip(branchPanel({ files: null, branchReview: { folder: "/own", base: { ...branchBase, commit: null }, uncommitted: null, onBaseChosen: vi.fn() } }));
    expect(screen.getByText("No commit is shared with origin/main.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Base: origin/main" })).toBeInTheDocument();
    expect(screen.queryByText(/3 commits/)).not.toBeInTheDocument();
  });

  it("names the scope and its base in the brief", () => {
    renderWithTooltip(branchPanel());
    fireEvent.click(screen.getByRole("button", { name: "Copy review brief" }));
    expect(mockCopyText.mock.lastCall![0]).toMatch(/^Review brief \(scope: everything on feat\/a since it left origin\/main\)\n/);
  });

  it("keeps the file on screen when another scope that has it loads", () => {
    const { rerender } = renderWithTooltip(branchPanel());
    fireEvent.click(screen.getAllByTitle("src/b.rs")[0]);
    rerender(branchPanel({ scope: "all", files: null, status: "loading" }));
    rerender(branchPanel({ scope: "all", files: [...files] }));
    expect(screen.getByText("hi")).toBeInTheDocument();
  });

  it("keeps a reviewed mark in All while the content is the same", () => {
    const whole = { ...files[0], contentId: "aaa" };
    const { rerender } = renderWithTooltip(branchPanel({ files: [whole] }));
    fireEvent.click(screen.getByRole("button", { name: "Mark src/a.rs reviewed" }));
    const part = { ...files[1], path: "src/a.rs", contentId: "aaa" };
    rerender(branchPanel({ scope: "all", files: [part] }));
    expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("1 of 1 reviewed");
    rerender(branchPanel({ scope: "all", files: [{ ...part, contentId: "bbb", hunks: [{ ...files[1].hunks[0], lines: [{ ...files[1].hunks[0].lines[0], content: "other" }] }] }] }));
    expect(screen.getByTestId("diff-reviewed-count")).toHaveTextContent("0 of 1 reviewed");
  });
});
