import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";

vi.mock("@tanstack/react-virtual", async () => {
  const { mockUseVirtualizer } = await import("@/test/mockReactVirtual");
  return { useVirtualizer: mockUseVirtualizer };
});

const { mockGetHljs } = vi.hoisted(() => ({ mockGetHljs: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/highlight", async () => {
  const actual = await vi.importActual<typeof import("@/lib/highlight")>("@/lib/highlight");
  return { ...actual, getHljs: mockGetHljs };
});

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { GitCommitList } from "./GitCommitList";
import { COMMIT_LOG_PAGE_SIZE } from "@/lib/gitCommits";

const COMMITS = [
  { hash: "aaaaaaa1111111111111111111111111111111", author: "Jane Doe", date: "2024-01-02T00:00:00+00:00", message: "fix the bug" },
  { hash: "bbbbbbb2222222222222222222222222222222", author: "John Roe", date: "2024-01-01T00:00:00+00:00", message: "initial commit" },
];

const DIFF = [
  {
    path: "src/a.rs",
    status: "M",
    hunks: [{ header: "@@ -1 +1 @@", lines: [{ origin: "-" as const, content: "old", oldLineno: 1, newLineno: null }] }],
  },
];

function mockInvokeByCommand(handlers: Record<string, unknown>) {
  mockInvoke.mockImplementation((cmd: string) => Promise.resolve(handlers[cmd] ?? []));
}

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("GitCommitList", () => {
  it("renders each commit's short hash, author, and message", async () => {
    mockInvokeByCommand({ read_git_commit_log: COMMITS });
    renderWithTooltip(<GitCommitList folder="/repo" />);

    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
    expect(screen.getByText("aaaaaaa")).toBeInTheDocument();
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("initial commit")).toBeInTheDocument();
  });

  it("renders a placeholder when there is no history", async () => {
    mockInvokeByCommand({ read_git_commit_log: [] });
    renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("renders the empty placeholder rather than crashing when the initial load fails", async () => {
    mockInvoke.mockRejectedValue(new Error("ssh timed out"));
    renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("passes the host through for a remote workspace", async () => {
    mockInvokeByCommand({ read_remote_git_commit_log: COMMITS });
    renderWithTooltip(<GitCommitList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_commit_log", {
        folder: "/repo",
        page: 0,
        pageSize: COMMIT_LOG_PAGE_SIZE,
        host: "dev.example.com",
      }),
    );
  });

  it("loads the next page when scrolled near the bottom", async () => {
    const fullPage = Array.from({ length: COMMIT_LOG_PAGE_SIZE }, (_, i) => ({
      hash: `commit${i}`,
      author: "Jane Doe",
      date: "2024-01-01T00:00:00+00:00",
      message: `commit number ${i}`,
    }));
    mockInvokeByCommand({ read_git_commit_log: fullPage });
    const { container } = renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("commit number 0")).toBeInTheDocument());
    mockInvoke.mockClear();
    mockInvokeByCommand({ read_git_commit_log: [] });

    const scrollable = container.querySelector("div[class*='overflow-y-auto']") as HTMLDivElement;
    Object.defineProperty(scrollable, "scrollHeight", { value: 500, configurable: true });
    Object.defineProperty(scrollable, "clientHeight", { value: 100, configurable: true });
    Object.defineProperty(scrollable, "scrollTop", { value: 450, configurable: true });
    fireEvent(scrollable, new Event("scroll", { bubbles: true }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_commit_log", {
        folder: "/repo",
        page: 1,
        pageSize: COMMIT_LOG_PAGE_SIZE,
      }),
    );
  });

  it("clicking a commit fetches and displays its diff via the shared diff-hunk renderer", async () => {
    mockInvokeByCommand({ read_git_commit_log: COMMITS, read_git_commit_diff: DIFF });
    renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getByText("fix the bug"));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_commit_diff", {
        folder: "/repo",
        hash: COMMITS[0].hash,
      }),
    );
    await waitFor(() => expect(screen.getByText("src/a.rs")).toBeInTheDocument());
    expect(screen.getByLabelText("Back to commit log")).toBeInTheDocument();
  });

  it("returns to the commit log when back is clicked", async () => {
    mockInvokeByCommand({ read_git_commit_log: COMMITS, read_git_commit_diff: DIFF });
    renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
    await userEvent.click(screen.getByText("fix the bug"));
    await waitFor(() => expect(screen.getByText("src/a.rs")).toBeInTheDocument());

    await userEvent.click(screen.getByLabelText("Back to commit log"));

    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
  });

  it("shows 'No changes' rather than hanging when the diff fetch fails", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "read_git_commit_diff") return Promise.reject(new Error("boom"));
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getByText("fix the bug"));

    await waitFor(() => expect(screen.getByText("No changes in this commit.")).toBeInTheDocument());
  });

  it("discards a stale diff response when a different commit is selected before it resolves", async () => {
    let resolveFirst!: (files: typeof DIFF) => void;
    const firstDiff = new Promise<typeof DIFF>((resolve) => {
      resolveFirst = resolve;
    });
    const secondDiff = [{ path: "src/b.rs", status: "A", hunks: [] }];

    mockInvoke.mockImplementation((cmd: string, args?: { hash?: string }) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "read_git_commit_diff" && args?.hash === COMMITS[0].hash) return firstDiff;
      if (cmd === "read_git_commit_diff" && args?.hash === COMMITS[1].hash) return Promise.resolve(secondDiff);
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    // Select the first commit (its diff fetch is left pending), back out to
    // the log, then select the second commit before the first's fetch settles.
    await userEvent.click(screen.getByText("fix the bug"));
    await userEvent.click(screen.getByLabelText("Back to commit log"));
    await userEvent.click(screen.getByText("initial commit"));
    await waitFor(() => expect(screen.getByText("src/b.rs")).toBeInTheDocument());

    resolveFirst(DIFF);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getByText("src/b.rs")).toBeInTheDocument();
    expect(screen.queryByText("src/a.rs")).not.toBeInTheDocument();
  });

  it("discards an in-flight page fetch from the previous workspace when the folder changes", async () => {
    let resolveOldPage!: (commits: typeof COMMITS) => void;
    const oldPage = new Promise<typeof COMMITS>((resolve) => {
      resolveOldPage = resolve;
    });
    const newFolderCommits = [
      { hash: "ccccccc3333333333333333333333333333333", author: "New Repo", date: "2024-02-01T00:00:00+00:00", message: "new repo commit" },
    ];

    mockInvoke.mockImplementation((cmd: string, args?: { folder?: string }) => {
      if (cmd !== "read_git_commit_log") return Promise.resolve([]);
      if (args?.folder === "/repo-a") return oldPage;
      return Promise.resolve(newFolderCommits);
    });
    const { rerender } = renderWithTooltip(<GitCommitList folder="/repo-a" />);
    rerender(<GitCommitList folder="/repo-b" />);
    await waitFor(() => expect(screen.getByText("new repo commit")).toBeInTheDocument());

    resolveOldPage(COMMITS);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getByText("new repo commit")).toBeInTheDocument();
    expect(screen.queryByText("fix the bug")).not.toBeInTheDocument();
  });
});
