import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockInvoke, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { GitSyncSection } from "./GitSyncSection";

const NO_UPSTREAM = { hasUpstream: false, ahead: 0, behind: 0 };
const UP_TO_DATE = { hasUpstream: true, ahead: 0, behind: 0 };
const AHEAD_AND_BEHIND = { hasUpstream: true, ahead: 2, behind: 3 };

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
});

describe("GitSyncSection", () => {
  it("shows a no-upstream message when the branch has no upstream configured", async () => {
    mockInvoke.mockResolvedValue(NO_UPSTREAM);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("No upstream configured.")).toBeInTheDocument());
  });

  it("shows an up-to-date message when ahead and behind are both zero", async () => {
    mockInvoke.mockResolvedValue(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());
  });

  it("shows ahead and behind counts against the upstream", async () => {
    mockInvoke.mockResolvedValue(AHEAD_AND_BEHIND);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("2 commits ahead of upstream")).toBeInTheDocument());
    expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument();
  });

  it("uses singular wording for exactly one commit ahead or behind", async () => {
    mockInvoke.mockResolvedValue({ hasUpstream: true, ahead: 1, behind: 1 });
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("1 commit ahead of upstream")).toBeInTheDocument());
    expect(screen.getByTitle("1 commit behind upstream")).toBeInTheDocument();
  });

  it("reports the loaded status through onStatusChange", async () => {
    mockInvoke.mockResolvedValue(AHEAD_AND_BEHIND);
    const onStatusChange = vi.fn();
    render(<GitSyncSection folder="/repo" onStatusChange={onStatusChange} />);
    await waitFor(() => expect(onStatusChange).toHaveBeenLastCalledWith(AHEAD_AND_BEHIND));
  });

  it("pushes via push_git_branch, then refreshes the sync status", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("2 commits ahead of upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("push_git_branch", { folder: "/repo" }));
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());
  });

  it("pulls via pull_git_branch, then refreshes the sync status", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Pull" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("pull_git_branch", { folder: "/repo" }));
  });

  it("fetches via fetch_git_remote, then refreshes the sync status", async () => {
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(AHEAD_AND_BEHIND);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Fetch" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("fetch_git_remote", { folder: "/repo" }));
  });

  it("calls onChanged after a successful sync action", async () => {
    mockInvoke.mockResolvedValueOnce(UP_TO_DATE).mockResolvedValueOnce(undefined).mockResolvedValueOnce(UP_TO_DATE);
    const onChanged = vi.fn();
    render(<GitSyncSection folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Fetch" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("routes actions through the remote command when remoteHost is set", async () => {
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_sync_status", {
        folder: "/repo",
        host: "dev.example.com",
      }),
    );

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("push_remote_git_branch", {
        folder: "/repo",
        host: "dev.example.com",
      }),
    );
  });

  it("routes pull through the remote command when remoteHost is set", async () => {
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Pull" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("pull_remote_git_branch", {
        folder: "/repo",
        host: "dev.example.com",
      }),
    );
  });

  it("routes fetch through the remote command when remoteHost is set", async () => {
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Fetch" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("fetch_remote_git_remote", {
        folder: "/repo",
        host: "dev.example.com",
      }),
    );
  });

  it("disables every action button while one is in flight", async () => {
    let resolvePush: () => void = () => {};
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockImplementationOnce(() => new Promise((resolve) => (resolvePush = () => resolve(undefined))))
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Push" }));
    expect(screen.getByRole("button", { name: "Push" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pull" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Fetch" })).toBeDisabled();

    resolvePush();
    await waitFor(() => expect(screen.getByRole("button", { name: "Pull" })).not.toBeDisabled());
  });

  it("surfaces a failed push as a toast error rather than proceeding silently", async () => {
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockRejectedValueOnce({ code: "git_error", message: "auth failed" })
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("auth failed"));
  });

  it("does not call onChanged when an action fails", async () => {
    mockInvoke
      .mockResolvedValueOnce(UP_TO_DATE)
      .mockRejectedValueOnce({ code: "git_error", message: "auth failed" })
      .mockResolvedValueOnce(UP_TO_DATE);
    const onChanged = vi.fn();
    render(<GitSyncSection folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("auth failed"));
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("re-reads the sync status after a failed action, so a partially-applied push isn't shown stale", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockRejectedValueOnce({ code: "git_error", message: "rejected non-fast-forward" })
      .mockResolvedValueOnce(UP_TO_DATE);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("2 commits ahead of upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Push" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("rejected non-fast-forward"));
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());
  });

  it("surfaces a failed pull (would overwrite local changes) as a toast error, without clearing the ahead/behind display", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockRejectedValueOnce({ code: "git_error", message: "local changes would be overwritten by merge" })
      .mockResolvedValueOnce(AHEAD_AND_BEHIND);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Pull" }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("local changes would be overwritten by merge"),
    );
    expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument();
  });

  it("offers Merge & resolve conflicts after a diverged pull failure", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockRejectedValueOnce({ code: "git_diverged", message: "your branch and the remote have diverged" })
      .mockResolvedValueOnce(AHEAD_AND_BEHIND);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Pull" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Merge & resolve conflicts" })).toBeInTheDocument());
  });

  it("does not offer Merge & resolve conflicts for a non-diverged pull failure", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockRejectedValueOnce({ code: "git_error", message: "auth failed" })
      .mockResolvedValueOnce(AHEAD_AND_BEHIND);
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Pull" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("auth failed"));
    expect(screen.queryByRole("button", { name: "Merge & resolve conflicts" })).not.toBeInTheDocument();
  });

  it("merges via merge_git_branch and opens the conflict resolution panel", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockRejectedValueOnce({ code: "git_diverged", message: "diverged" })
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockResolvedValueOnce(undefined) // merge_git_branch
      .mockResolvedValueOnce([{ path: "a.txt", resolvable: true, reason: null, hunks: [{ id: "0", ours: "x", theirs: "y" }] }]); // list_git_conflicts
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Pull" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Merge & resolve conflicts" })).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Merge & resolve conflicts" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("merge_git_branch", { folder: "/repo" }));
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Merge & resolve conflicts" })).not.toBeInTheDocument();
  });

  it("aborts the merge via abort_git_merge when Abort is clicked in the panel", async () => {
    mockInvoke
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockRejectedValueOnce({ code: "git_diverged", message: "diverged" })
      .mockResolvedValueOnce(AHEAD_AND_BEHIND)
      .mockResolvedValueOnce(undefined) // merge_git_branch
      .mockResolvedValueOnce([{ path: "b.bin", resolvable: false, reason: "binary conflict", hunks: [] }]) // list_git_conflicts
      .mockResolvedValueOnce(undefined) // abort_git_merge
      .mockResolvedValueOnce(AHEAD_AND_BEHIND); // read_git_sync_status refresh
    render(<GitSyncSection folder="/repo" />);
    await waitFor(() => expect(screen.getByTitle("3 commits behind upstream")).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Pull" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Merge & resolve conflicts" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "Merge & resolve conflicts" }));
    await waitFor(() => expect(screen.getByText("b.bin")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Abort" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("abort_git_merge", { folder: "/repo" }));
    await waitFor(() => expect(screen.queryByText("b.bin")).not.toBeInTheDocument());
  });
});
