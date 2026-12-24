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

const { mockInvoke, mockWorkspacesState } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockWorkspacesState: { workspaces: [] as unknown[], layouts: {} as Record<string, unknown> },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => mockWorkspacesState } }));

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
  mockWorkspacesState.workspaces = [];
  mockWorkspacesState.layouts = {};
});

describe("GitCommitList", () => {
  it("renders each commit's short hash, author, and message", async () => {
    mockInvokeByCommand({ read_git_commit_log: COMMITS });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);

    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
    expect(screen.getByText("aaaaaaa")).toBeInTheDocument();
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
    expect(screen.getByText("initial commit")).toBeInTheDocument();
  });

  it("renders a placeholder when there is no history", async () => {
    mockInvokeByCommand({ read_git_commit_log: [] });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("shows a visible error state rather than an empty list when the initial load fails", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      return Promise.reject(new Error("ssh timed out"));
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());
    expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();
  });

  it("retries the commit log load from the error state via the Retry action", async () => {
    let logCallCount = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      if (cmd === "read_git_commit_log") {
        logCallCount += 1;
        return logCallCount === 1 ? Promise.reject(new Error("ssh timed out")) : Promise.resolve(COMMITS);
      }
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
  });

  it("passes the host through for a remote workspace", async () => {
    mockInvokeByCommand({ read_remote_git_commit_log: COMMITS });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" remoteHost="dev.example.com" />);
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
    const { container } = renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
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
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getByText("fix the bug"));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_commit_diff", {
        folder: "/repo",
        hash: COMMITS[0].hash,
      }),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: /a\.rs.*src/ })).toBeInTheDocument());
    expect(screen.getByLabelText("Back to commit log")).toBeInTheDocument();
  });

  it("returns to the commit log when back is clicked", async () => {
    mockInvokeByCommand({ read_git_commit_log: COMMITS, read_git_commit_diff: DIFF });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
    await userEvent.click(screen.getByText("fix the bug"));
    await waitFor(() => expect(screen.getByRole("button", { name: /a\.rs.*src/ })).toBeInTheDocument());

    await userEvent.click(screen.getByLabelText("Back to commit log"));

    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
  });

  it("shows an error with a retry, not 'No changes', when the diff fetch fails", async () => {
    let diffCalls = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "read_git_commit_diff") return ++diffCalls === 1 ? Promise.reject(new Error("boom")) : Promise.resolve(DIFF);
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getByText("fix the bug"));

    await waitFor(() => expect(screen.getByText("Couldn't load diff — boom")).toBeInTheDocument());
    expect(screen.queryByText("No changes in this commit.")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /a\.rs.*src/ })).toBeInTheDocument());
  });

  it("says that older commits could not be loaded, and loads them on retry", async () => {
    const page = (n: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ hash: `p${n}c${i}`, author: "J", date: "2024-01-01T00:00:00+00:00", message: `page ${n} commit ${i}` }));
    let nextPageCalls = 0;
    mockInvoke.mockImplementation((cmd: string, args?: { page?: number }) => {
      if (cmd !== "read_git_commit_log") return Promise.resolve([]);
      if (args?.page === 0) return Promise.resolve(page(0, COMMIT_LOG_PAGE_SIZE));
      return ++nextPageCalls === 1 ? Promise.reject(new Error("host gone")) : Promise.resolve(page(1, 1));
    });
    const { container } = renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("page 0 commit 0")).toBeInTheDocument());

    const scrollable = container.querySelector("div[class*='overflow-y-auto']") as HTMLDivElement;
    fireEvent.scroll(scrollable);
    await waitFor(() => expect(screen.getByText("Couldn't load older commits — host gone")).toBeInTheDocument());
    fireEvent.scroll(scrollable);
    expect(nextPageCalls).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("page 1 commit 0")).toBeInTheDocument());
    expect(screen.queryByText(/older commits/)).not.toBeInTheDocument();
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
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    // Select the first commit (its diff fetch is left pending), back out to
    // the log, then select the second commit before the first's fetch settles.
    await userEvent.click(screen.getByText("fix the bug"));
    await userEvent.click(screen.getByLabelText("Back to commit log"));
    await userEvent.click(screen.getByText("initial commit"));
    await waitFor(() => expect(screen.getByRole("button", { name: /b\.rs.*src/ })).toBeInTheDocument());

    resolveFirst(DIFF);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getByRole("button", { name: /b\.rs.*src/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /a\.rs.*src/ })).not.toBeInTheDocument();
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
    const { rerender } = renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo-a" />);
    rerender(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo-b" />);
    await waitFor(() => expect(screen.getByText("new repo commit")).toBeInTheDocument());

    resolveOldPage(COMMITS);
    await new Promise((r) => setTimeout(r, 0));

    expect(screen.getByText("new repo commit")).toBeInTheDocument();
    expect(screen.queryByText("fix the bug")).not.toBeInTheDocument();
  });

  it("cherry-picks a commit onto the current branch and reports back once it applies cleanly", async () => {
    const onChanged = vi.fn();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      if (cmd === "cherry_pick_git_commit") return Promise.resolve({ inProgress: false, conflicted: false });
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: /Cherry-pick/ })[0]);

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("cherry_pick_git_commit", { folder: "/repo", commitId: COMMITS[0].hash }),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("asks before cherry-picking under a working agent, and only picks once confirmed", async () => {
    mockWorkspacesState.workspaces = [{ id: "ws-2", name: "api", folder: "/repo/api" }];
    mockWorkspacesState.layouts = { "ws-2": { root: { type: "leaf", session: { kind: "agent", status: "working" } } } };
    mockInvokeByCommand({
      read_git_commit_log: COMMITS,
      git_cherry_pick_state: { inProgress: false, conflicted: false },
      cherry_pick_git_commit: { inProgress: false, conflicted: false },
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Cherry-pick" })[0]);
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("1 agent is working in this folder (api).");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockInvoke).not.toHaveBeenCalledWith("cherry_pick_git_commit", expect.anything());

    await userEvent.click(screen.getAllByRole("button", { name: "Cherry-pick" })[0]);
    await userEvent.click(await screen.findByRole("button", { name: "Cherry-pick anyway" }));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("cherry_pick_git_commit", { folder: "/repo", commitId: COMMITS[0].hash }),
    );
  });

  it("passes the host through when cherry-picking in a remote workspace", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_remote_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "remote_git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      if (cmd === "cherry_pick_remote_git_commit") return Promise.resolve({ inProgress: false, conflicted: false });
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: /Cherry-pick/ })[0]);

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("cherry_pick_remote_git_commit", {
        folder: "/repo",
        commitId: COMMITS[0].hash,
        host: "dev.example.com",
      }),
    );
  });

  it("hands off to the conflict resolution panel when a cherry-pick conflicts", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      if (cmd === "cherry_pick_git_commit") return Promise.resolve({ inProgress: true, conflicted: true });
      if (cmd === "list_git_conflicts") {
        return Promise.resolve([
          { path: "a.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "mine", theirs: "theirs" }] },
        ]);
      }
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: /Cherry-pick/ })[0]);

    await waitFor(() => expect(screen.getByText("Cherry-pick paused on a conflict.")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
  });

  it("resumes a cherry-pick left in progress from a previous session and can abort it", async () => {
    const onChanged = vi.fn();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: true, conflicted: false });
      if (cmd === "abort_git_cherry_pick") return Promise.resolve(undefined);
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" onChanged={onChanged} />);

    await waitFor(() => expect(screen.getByText("Cherry-pick in progress.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Abort" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("abort_git_cherry_pick", { folder: "/repo" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
  });

  it("reloads the commit list once a clean cherry-pick settles, so the new commit appears", async () => {
    let logCallCount = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") {
        logCallCount += 1;
        return Promise.resolve(logCallCount === 1 ? COMMITS : [...COMMITS, { hash: "ccc", author: "New", date: "2024-03-01T00:00:00+00:00", message: "picked commit" }]);
      }
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      if (cmd === "cherry_pick_git_commit") return Promise.resolve({ inProgress: false, conflicted: false });
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: /Cherry-pick/ })[0]);

    await waitFor(() => expect(screen.getByText("picked commit")).toBeInTheDocument());
    expect(logCallCount).toBe(2);
  });

  it("hands off to the conflict resolution panel for a remote cherry-pick conflict and can abort it remotely", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_remote_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "remote_git_cherry_pick_state") return Promise.resolve({ inProgress: false, conflicted: false });
      if (cmd === "cherry_pick_remote_git_commit") return Promise.resolve({ inProgress: true, conflicted: true });
      if (cmd === "list_remote_git_conflicts") {
        return Promise.resolve([{ path: "b.txt", resolvable: false, reason: "binary file", hunks: [] }]);
      }
      if (cmd === "abort_remote_git_cherry_pick") return Promise.resolve(undefined);
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: /Cherry-pick/ })[0]);

    await waitFor(() => expect(screen.getByText("Cherry-pick paused on a conflict.")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("b.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Abort" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("abort_remote_git_cherry_pick", { folder: "/repo", host: "dev.example.com" }),
    );
  });

  it("clicking Continue on a resumed, non-conflicted cherry-pick calls continue and settles once clean", async () => {
    const onChanged = vi.fn();
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "git_cherry_pick_state") return Promise.resolve({ inProgress: true, conflicted: false });
      if (cmd === "continue_git_cherry_pick") return Promise.resolve({ inProgress: false, conflicted: false });
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" onChanged={onChanged} />);

    await waitFor(() => expect(screen.getByText("Cherry-pick in progress.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("continue_git_cherry_pick", { folder: "/repo" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText("fix the bug")).toBeInTheDocument());
  });

  it("shows an error toast and keeps the operation reachable when the initial cherry-pick state check fails", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_commit_log") return Promise.resolve(COMMITS);
      if (cmd === "git_cherry_pick_state") return Promise.reject(new Error("ssh timed out"));
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitCommitList repoPrefix="" worktrees={[]} folder="/repo" />);

    await waitFor(() => expect(screen.getByText("Couldn’t determine cherry-pick state.")).toBeInTheDocument());
    expect(screen.queryByText("fix the bug")).not.toBeInTheDocument();
  });
});
