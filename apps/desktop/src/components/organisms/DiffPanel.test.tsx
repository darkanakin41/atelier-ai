import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/highlight", async () => {
  const actual = await vi.importActual<typeof import("@/lib/highlight")>("@/lib/highlight");
  return { ...actual, getHljs: mockGetHljs };
});

beforeEach(() => {
  mockGetHljs.mockClear();
});

import { DiffPanel } from "./DiffPanel";
import type { FileDiff } from "@/lib/gitDiff";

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
    render(<DiffPanel files={[]} status="done" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
  });

  it("still shows the scope control when the current scope has no files", () => {
    const onScopeChange = vi.fn();
    render(<DiffPanel files={[]} status="done" scope="staged" onScopeChange={onScopeChange} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /unstaged/i }));
    expect(onScopeChange).toHaveBeenCalledWith("unstaged");
  });

  it("shows a loading skeleton instead of 'no changes' while the initial fetch is in flight", () => {
    render(<DiffPanel files={null} status="loading" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByLabelText(/loading diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows a loading skeleton for the idle pre-fetch state too", () => {
    render(<DiffPanel files={null} status="idle" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByLabelText(/loading diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
  });

  it("shows an error state instead of 'no changes' when the fetch failed", () => {
    render(<DiffPanel files={null} status="error" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByText(/couldn't load diff/i)).toBeInTheDocument();
    expect(screen.queryByText(/no changes/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/loading diff/i)).not.toBeInTheDocument();
  });

  it("renders the file list and auto-selects the first file's hunks", () => {
    render(<DiffPanel files={files} status="done" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("src/b.rs")).toBeInTheDocument();
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.getByText("new")).toBeInTheDocument();
  });

  it("keeps showing the existing file list while a background refetch (e.g. scope toggle) is loading", () => {
    render(<DiffPanel files={files} status="loading" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.queryByLabelText(/loading diff/i)).not.toBeInTheDocument();
  });

  it("selecting a different file shows its hunks", () => {
    render(<DiffPanel files={files} status="done" scope="all" onScopeChange={vi.fn()} />);
    fireEvent.click(screen.getByText("src/b.rs"));
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("shows a 'no hunks (rename only)' state for a rename with no content changes", () => {
    const renameOnly: FileDiff[] = [{ path: "src/renamed.rs", status: "R", hunks: [] }];
    render(<DiffPanel files={renameOnly} status="done" scope="all" onScopeChange={vi.fn()} />);
    expect(screen.getByText(/no hunks/i)).toBeInTheDocument();
  });

  it("toggling unified/split switches DiffHunkView's layout without refetching", () => {
    render(<DiffPanel files={files} status="done" scope="all" onScopeChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /unified/i }));
    expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
  });

  it("clicking a scope option calls onScopeChange with that scope", () => {
    const onScopeChange = vi.fn();
    render(<DiffPanel files={files} status="done" scope="all" onScopeChange={onScopeChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Staged" }));
    expect(onScopeChange).toHaveBeenCalledWith("staged");
  });

  it("forwards the selected file's path to DiffHunkView, triggering language-aware highlighting", () => {
    render(<DiffPanel files={files} status="done" scope="all" onScopeChange={vi.fn()} />);
    // src/a.rs is a recognized language (rust), so DiffHunkView should have
    // requested the highlighter — proving `selected.path` reached it.
    expect(mockGetHljs).toHaveBeenCalled();
  });

  it("does not trigger highlighting for a file with no recognized language", () => {
    const unknownExt: FileDiff[] = [
      { path: "src/unknown.xyz", status: "M", hunks: [{ header: "@@ -1,1 +1,1 @@", lines: [{ origin: "+", content: "x", oldLineno: null, newLineno: 1 }] }] },
    ];
    render(<DiffPanel files={unknownExt} status="done" scope="all" onScopeChange={vi.fn()} />);
    expect(mockGetHljs).not.toHaveBeenCalled();
  });
});
