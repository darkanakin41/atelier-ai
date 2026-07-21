import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect } from "vitest";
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
  it("shows a 'no changes' state when files is empty", () => {
    render(<DiffPanel files={[]} />);
    expect(screen.getByText(/no changes/i)).toBeInTheDocument();
  });

  it("renders the file list and auto-selects the first file's hunks", () => {
    render(<DiffPanel files={files} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("src/b.rs")).toBeInTheDocument();
    expect(screen.getByText("old")).toBeInTheDocument();
    expect(screen.getByText("new")).toBeInTheDocument();
  });

  it("selecting a different file shows its hunks", () => {
    render(<DiffPanel files={files} />);
    fireEvent.click(screen.getByText("src/b.rs"));
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(screen.queryByText("old")).not.toBeInTheDocument();
  });

  it("shows a 'no hunks (rename only)' state for a rename with no content changes", () => {
    const renameOnly: FileDiff[] = [{ path: "src/renamed.rs", status: "R", hunks: [] }];
    render(<DiffPanel files={renameOnly} />);
    expect(screen.getByText(/no hunks/i)).toBeInTheDocument();
  });

  it("toggling unified/split switches DiffHunkView's layout without refetching", () => {
    render(<DiffPanel files={files} />);
    fireEvent.click(screen.getByRole("button", { name: /split/i }));
    expect(screen.getAllByTestId("diff-split-row").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /unified/i }));
    expect(screen.getAllByTestId("diff-line-unified").length).toBeGreaterThan(0);
  });
});
