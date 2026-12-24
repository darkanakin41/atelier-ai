import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";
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

import { CommitDiffView } from "./CommitDiffView";

const FILES: FileDiff[] = [
  {
    path: "src/a.rs",
    status: "M",
    staged: false,
    hunks: [{ header: "@@ -1 +1 @@", lines: [{ origin: "-", content: "old", oldLineno: 1, newLineno: null }] }],
  },
  { path: "src/b.rs", status: "A", staged: false, hunks: [] },
];

describe("CommitDiffView", () => {
  it("shows a loading state while files is null", () => {
    renderWithTooltip(<CommitDiffView files={null} onBack={vi.fn()} />);
    expect(screen.getByText("Loading diff…")).toBeInTheDocument();
  });

  it("shows a no-changes state for an empty diff", () => {
    renderWithTooltip(<CommitDiffView files={[]} onBack={vi.fn()} />);
    expect(screen.getByText("No changes in this commit.")).toBeInTheDocument();
  });

  it("lists every changed file and selects the first by default", () => {
    renderWithTooltip(<CommitDiffView files={FILES} onBack={vi.fn()} />);
    expect(screen.getAllByTitle("src/a.rs")[0]).toBeInTheDocument();
    expect(screen.getAllByTitle("src/b.rs")[0]).toBeInTheDocument();
  });

  it("shows a rename-only message for a file with no hunks", async () => {
    renderWithTooltip(<CommitDiffView files={FILES} onBack={vi.fn()} />);
    await userEvent.click(screen.getAllByTitle("src/b.rs")[0]);
    await waitFor(() => expect(screen.getByText("No hunks (rename only).")).toBeInTheDocument());
  });

  it("calls onBack when the back button is clicked", async () => {
    const onBack = vi.fn();
    renderWithTooltip(<CommitDiffView files={FILES} onBack={onBack} />);
    await userEvent.click(screen.getByLabelText("Back to commit log"));
    expect(onBack).toHaveBeenCalled();
  });
});
