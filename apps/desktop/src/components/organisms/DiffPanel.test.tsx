import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DiffPanel } from "./DiffPanel";
import type { FileDiff } from "@/lib/gitDiff";

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/highlight", async () => {
  const actual = await vi.importActual<typeof import("@/lib/highlight")>("@/lib/highlight");
  return { ...actual, getHljs: mockGetHljs };
});

beforeEach(() => {
  mockGetHljs.mockClear();
});

const files: FileDiff[] = [
  {
    path: "src/a.rs",
    status: "M",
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
  { path: "src/b.rs", status: "A", hunks: [{ header: "@@ -0,0 +1,1 @@", lines: [{ origin: "+", content: "hi", oldLineno: null, newLineno: 1 }] }] },
];

describe("DiffPanel", () => {
  it("shows a 'no changes' state when files is empty and the fetch is done", () => {
    render(<DiffPanel files={[]} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
  });

  it("still shows the scope control when the current scope has no files", () => {
    const onScopeChange = vi.fn();
    render(<DiffPanel files={[]} status="done" error={null} scope="staged" onScopeChange={onScopeChange} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /unstaged/i }));
    expect(onScopeChange).toHaveBeenCalledWith("unstaged");
  });

  it("shows a loading skeleton instead of 'no changes' while the initial fetch is in flight", () => {
    render(<DiffPanel files={null} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByLabelText(/loading diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows a loading skeleton for the idle pre-fetch state too", () => {
    render(<DiffPanel files={null} status="idle" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByLabelText(/loading diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows an error state instead of 'no changes' when the fetch failed", () => {
    render(<DiffPanel files={null} status="error" error="not a git repository" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/loading diff/i)).not.toBeInTheDocument();
  });

  it("keeps showing the error (not the loading skeleton) while a repeat fetch after a failure is in flight", () => {
    render(<DiffPanel files={null} status="loading" error="not a git repository" scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/loading diff/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh diff/i })).toBeDisabled();
  });

  it("renders the file list and auto-selects the first file's hunks", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("src/b.rs")).toBeInTheDocument();
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.getByText("new")).toBeInTheDocument();
  });

  it("keeps showing the existing file list while a background refetch (e.g. scope toggle) is loading", () => {
    render(<DiffPanel files={files} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.queryByLabelText(/loading diff/i)).not.toBeInTheDocument();
  });

  it("selecting a different file shows its hunks", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByText("src/b.rs"));
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("shows a 'no hunks (rename only)' state for a rename with no content changes", () => {
    const renameOnly: FileDiff[] = [{ path: "src/renamed.rs", status: "R", hunks: [] }];
    render(<DiffPanel files={renameOnly} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.getByText(/no hunks/i)).toBeInTheDocument();
  });

  it("toggling unified/split switches DiffHunkList's layout without refetching", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /unified/i }));
    expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
  });

  it("clicking a scope option calls onScopeChange with that scope", () => {
    const onScopeChange = vi.fn();
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={onScopeChange} updatedAt={null} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    expect(onScopeChange).toHaveBeenCalledWith("staged");
  });

  it("forwards the selected file's path to DiffHunkList, triggering language-aware highlighting", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    // src/a.rs is a recognized language (rust), so DiffHunkList should have
    // requested the highlighter — proving `selected.path` reached it.
    expect(mockGetHljs).toHaveBeenCalled();
  });

  it("does not trigger highlighting for a file with no recognized language", () => {
    const unknownExt: FileDiff[] = [
      { path: "src/unknown.xyz", status: "M", hunks: [{ header: "@@ -1,1 +1,1 @@", lines: [{ origin: "+", content: "x", oldLineno: null, newLineno: 1 }] }] },
    ];
    render(<DiffPanel files={unknownExt} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(mockGetHljs).not.toHaveBeenCalled();
  });

  it("shows per-file +/- counts and a total in the Files header", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    // src/a.rs: +1/-1, src/b.rs: +1/-0 → total +2/-1
    const total = screen.getByTestId("diff-total-stat");
    expect(total).toHaveTextContent("+2");
    expect(total).toHaveTextContent("-1");

    // Each row must show its own file's counts, not the aggregate total.
    const rowA = screen.getByText("src/a.rs").closest("button")!;
    const rowB = screen.getByText("src/b.rs").closest("button")!;
    expect(rowA).toHaveTextContent("+1");
    expect(rowA).toHaveTextContent("-1");
    expect(rowB).toHaveTextContent("+1");
    expect(rowB.textContent).not.toMatch(/-\d/);
  });

  it("shows no total badge when the diff has no added/removed lines", () => {
    const renameOnly: FileDiff[] = [{ path: "src/renamed.rs", status: "R", hunks: [] }];
    render(<DiffPanel files={renameOnly} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.queryByTestId("diff-total-stat")).not.toBeInTheDocument();
  });

  it("clicking the refresh button calls onRefresh", () => {
    const onRefresh = vi.fn();
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole("button", { name: /refresh diff/i }));
    expect(onRefresh).toHaveBeenCalled();
  });

  it("shows no 'last updated' label until a diff has loaded", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={null} onRefresh={vi.fn()} />);
    expect(screen.queryByText(/updated/i)).not.toBeInTheDocument();
  });

  it("shows a 'last updated' label once updatedAt is set", () => {
    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={Date.now()} onRefresh={vi.fn()} />);
    expect(screen.getByText(/updated/i)).toBeInTheDocument();
  });

  it("disables the refresh button while a fetch is in flight", () => {
    render(<DiffPanel files={files} status="loading" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={Date.now()} onRefresh={vi.fn()} />);
    expect(screen.getByRole("button", { name: /refresh diff/i })).toBeDisabled();
  });

  it("keeps the 'last updated' label aging when nothing else re-renders the panel", () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-01T00:00:00Z");
    vi.setSystemTime(now);
    const updatedAt = now.getTime() - 59_000;

    render(<DiffPanel files={files} status="done" error={null} scope="all" onScopeChange={vi.fn()} updatedAt={updatedAt} onRefresh={vi.fn()} />);
    expect(screen.getByText(/updated just now/i)).toBeInTheDocument();

    vi.setSystemTime(new Date(now.getTime() + 61_000));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(screen.getByText(/updated 2m ago/i)).toBeInTheDocument();

    vi.useRealTimers();
  });
});
