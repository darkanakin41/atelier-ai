import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockInvoke, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { GitRebaseSection } from "./GitRebaseSection";

const IDLE = { inProgress: false, conflicted: false };
const IN_PROGRESS = { inProgress: true, conflicted: false };
const CONFLICTED = { inProgress: true, conflicted: true };

const COMMITS = [
  { hash: "aaa1111", author: "A", date: "2024-01-01T00:00:00Z", message: "first" },
  { hash: "bbb2222", author: "A", date: "2024-01-02T00:00:00Z", message: "second" },
];

function mockInvokeByCommand(handlers: Record<string, unknown>) {
  mockInvoke.mockImplementation((cmd: string) => {
    if (cmd in handlers) return Promise.resolve(handlers[cmd]);
    return Promise.reject(new Error(`unexpected invoke: ${cmd}`));
  });
}

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
});

describe("GitRebaseSection", () => {
  it("renders nothing while the initial rebase-state check is pending", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    const { container } = render(<GitRebaseSection folder="/repo" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the base-ref planning form when idle", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Load commits" })).toBeDisabled();
  });

  it("loads commits into a plan once a base ref is entered", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("list_git_rebase_commits", { folder: "/repo", base: "origin/main" }),
    );
    expect(screen.getByText("first")).toBeInTheDocument();
    expect(screen.getByText("second")).toBeInTheDocument();
  });

  it("shows an empty message when the base has no commits ahead of it", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: [] });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));

    await waitFor(() => expect(screen.getByText("No commits between origin/main and HEAD.")).toBeInTheDocument());
  });

  it("reorders the plan when a move button is clicked, then applies in the new order", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS, apply_git_rebase: IDLE });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Move commit bbb2222 up" }));
    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("apply_git_rebase", {
        folder: "/repo",
        base: "origin/main",
        plan: [
          { hash: "bbb2222", action: "pick" },
          { hash: "aaa1111", action: "pick" },
        ],
      }),
    );
  });

  it("applies a chosen action (e.g. drop) as part of the plan", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS, apply_git_rebase: IDLE });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.selectOptions(screen.getByLabelText("Action for commit aaa1111"), "drop");
    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("apply_git_rebase", {
        folder: "/repo",
        base: "origin/main",
        plan: [
          { hash: "aaa1111", action: "drop" },
          { hash: "bbb2222", action: "pick" },
        ],
      }),
    );
  });

  it("clears the plan and calls onChanged once a clean apply finishes", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS, apply_git_rebase: IDLE });
    const onChanged = vi.fn();
    render(<GitRebaseSection folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.queryByText("first")).not.toBeInTheDocument();
  });

  it("cancels the loaded plan without applying anything", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("first")).not.toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalledWith("apply_git_rebase", expect.anything());
  });

  it("surfaces a failed apply as a toast error and keeps the plan visible", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS });
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "git_rebase_state") return Promise.resolve(IDLE);
      if (cmd === "list_git_rebase_commits") return Promise.resolve(COMMITS);
      if (cmd === "apply_git_rebase") return Promise.reject({ code: "dirty_working_tree", message: "commit or stash first" });
      return Promise.reject(new Error(`unexpected invoke: ${cmd}`));
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("commit or stash first"));
    expect(screen.getByText("first")).toBeInTheDocument();
  });

  it("shows Continue/Abort controls when a rebase is already in progress on mount (resume after restart)", async () => {
    mockInvokeByCommand({ git_rebase_state: IN_PROGRESS });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Rebase in progress.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abort" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Base (rebase onto)")).not.toBeInTheDocument();
  });

  it("shows the conflict resolution panel when a resumed rebase is paused on a conflict", async () => {
    mockInvokeByCommand({
      git_rebase_state: CONFLICTED,
      list_git_conflicts: [{ path: "a.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "x", theirs: "y" }] }],
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Rebase paused on a conflict.")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
  });

  it("continues the rebase via continue_git_rebase when Continue is clicked", async () => {
    mockInvokeByCommand({ git_rebase_state: IN_PROGRESS, continue_git_rebase: IDLE });
    const onChanged = vi.fn();
    render(<GitRebaseSection folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("continue_git_rebase", { folder: "/repo" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("clears the stale loaded plan once Continue resolves the rebase, instead of leaving it applyable again", async () => {
    let conflictListCalls = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "git_rebase_state") return Promise.resolve(IDLE);
      if (cmd === "list_git_rebase_commits") return Promise.resolve(COMMITS);
      if (cmd === "apply_git_rebase") return Promise.resolve(CONFLICTED);
      if (cmd === "list_git_conflicts") {
        conflictListCalls += 1;
        return Promise.resolve(
          conflictListCalls === 1
            ? [{ path: "a.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "x", theirs: "y" }] }]
            : [],
        );
      }
      if (cmd === "resolve_git_conflict_hunk") return Promise.resolve(true);
      if (cmd === "continue_git_rebase") return Promise.resolve(IDLE);
      return Promise.reject(new Error(`unexpected invoke: ${cmd}`));
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    expect(screen.queryByText("first")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply rebase" })).not.toBeInTheDocument();
  });

  it("aborts the rebase via abort_git_rebase when Abort is clicked", async () => {
    mockInvokeByCommand({ git_rebase_state: IN_PROGRESS, abort_git_rebase: undefined });
    const onChanged = vi.fn();
    render(<GitRebaseSection folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Abort" })).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Abort" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("abort_git_rebase", { folder: "/repo" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
  });

  it("shows the conflict panel directly when Apply resolves with a conflict (not just on resumed mount)", async () => {
    mockInvokeByCommand({
      git_rebase_state: IDLE,
      list_git_rebase_commits: COMMITS,
      apply_git_rebase: CONFLICTED,
      list_git_conflicts: [{ path: "a.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "x", theirs: "y" }] }],
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));

    await waitFor(() => expect(screen.getByText("Rebase paused on a conflict.")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
  });

  it("advances to a second conflict round after Continue resolves with another conflict, instead of stalling on the stale panel", async () => {
    const ROUND1_FILE = { path: "round1.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "x", theirs: "y" }] };
    const ROUND2_FILE = { path: "round2.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "x", theirs: "y" }] };
    let conflictListCalls = 0;
    let continueCalls = 0;
    mockInvoke.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "git_rebase_state") return Promise.resolve(CONFLICTED);
      if (cmd === "list_git_conflicts") {
        conflictListCalls += 1;
        // 1st mount of round 1's panel: one file to resolve.
        if (conflictListCalls === 1) return Promise.resolve([ROUND1_FILE]);
        // Re-fetch after resolving that file's only hunk: nothing left in round 1.
        if (conflictListCalls === 2) return Promise.resolve([]);
        // Fresh mount of round 2's panel (after Continue advances the round): its own file.
        return Promise.resolve([ROUND2_FILE]);
      }
      if (cmd === "resolve_git_conflict_hunk") return Promise.resolve(true);
      if (cmd === "continue_git_rebase") {
        continueCalls += 1;
        return Promise.resolve(CONFLICTED);
      }
      return Promise.reject(new Error(`unexpected invoke: ${cmd} ${JSON.stringify(args)}`));
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("round1.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    // Resolving the only hunk in round 1 fires ConflictResolutionPanel's
    // onResolved -> handleContinue -> continue_git_rebase, which comes back
    // still conflicted (round 2). The panel must remount onto round 2's
    // conflicts rather than being stuck showing round 1's now-empty list.
    await waitFor(() => expect(continueCalls).toBe(1));
    await waitFor(() => expect(screen.getByText("round2.txt")).toBeInTheDocument());
    expect(screen.queryByText("No conflicts to resolve.")).not.toBeInTheDocument();
  });

  it("guards Continue against a double-click while a continue is already in flight", async () => {
    let resolveContinue: (value: typeof IDLE) => void = () => {};
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "git_rebase_state") return Promise.resolve(IN_PROGRESS);
      if (cmd === "continue_git_rebase") return new Promise((resolve) => (resolveContinue = resolve));
      return Promise.reject(new Error(`unexpected invoke: ${cmd}`));
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    resolveContinue(IDLE);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2)); // initial state read + exactly one continue call
  });

  it("re-reads rebase state after a failed Continue, so the user still lands on a Continue/Abort screen", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "git_rebase_state") return Promise.resolve(IN_PROGRESS);
      if (cmd === "continue_git_rebase") return Promise.reject({ code: "git_error", message: "a hook failed" });
      return Promise.reject(new Error(`unexpected invoke: ${cmd}`));
    });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("a hook failed"));
    // Still on the in-progress screen with a way forward, not silently stuck.
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abort" })).toBeInTheDocument();
  });

  it("shows a retry option instead of the plan form when the initial rebase-state check fails", async () => {
    mockInvoke.mockRejectedValue({ code: "ssh_error", message: "connection refused" });
    render(<GitRebaseSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Couldn’t determine rebase state.")).toBeInTheDocument());
    expect(screen.queryByLabelText("Base (rebase onto)")).not.toBeInTheDocument();

    mockInvokeByCommand({ git_rebase_state: IDLE });
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());
  });

  it("routes reads and writes through the remote command when remoteHost is set", async () => {
    mockInvokeByCommand({
      remote_git_rebase_state: IDLE,
      list_remote_git_rebase_commits: COMMITS,
      apply_remote_git_rebase: IDLE,
    });
    render(<GitRebaseSection folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remote_git_rebase_state", { folder: "/repo", host: "dev.example.com" }),
    );

    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("list_remote_git_rebase_commits", {
        folder: "/repo",
        base: "origin/main",
        host: "dev.example.com",
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Apply rebase" }));
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("apply_remote_git_rebase", {
        folder: "/repo",
        base: "origin/main",
        plan: [
          { hash: "aaa1111", action: "pick" },
          { hash: "bbb2222", action: "pick" },
        ],
        host: "dev.example.com",
      }),
    );
  });

  it("clears a loaded plan when the workspace switches, so it can't be applied against the wrong repo", async () => {
    mockInvokeByCommand({ git_rebase_state: IDLE, list_git_rebase_commits: COMMITS });
    const { rerender } = render(<GitRebaseSection folder="/repo-a" />);
    await waitFor(() => expect(screen.getByLabelText("Base (rebase onto)")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Base (rebase onto)"), "origin/main");
    await userEvent.click(screen.getByRole("button", { name: "Load commits" }));
    await waitFor(() => expect(screen.getByText("first")).toBeInTheDocument());

    rerender(<GitRebaseSection folder="/repo-b" />);

    await waitFor(() => expect(screen.queryByText("first")).not.toBeInTheDocument());
  });
});
