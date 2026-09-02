import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { mockInvoke, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { GitWorktreeList } from "./GitWorktreeList";

const REPO_INFO = {
  isRepo: true,
  branch: "main",
  dirtyCount: 0,
  worktrees: [
    { path: "/repo-wt-a", branch: "feature-a" },
    { path: "/repo-wt-b", branch: null },
  ],
};

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
});

describe("GitWorktreeList", () => {
  it("renders each worktree's path and branch", async () => {
    mockInvoke.mockResolvedValue(REPO_INFO);
    render(<GitWorktreeList folder="/repo" />);

    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());
    expect(screen.getByText("feature-a")).toBeInTheDocument();
    expect(screen.getByText("/repo-wt-b")).toBeInTheDocument();
    expect(screen.getByText("(detached)")).toBeInTheDocument();
  });

  it("renders a placeholder when there are no worktrees", async () => {
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    render(<GitWorktreeList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("creates a worktree via create_git_worktree, then refreshes the list", async () => {
    mockInvoke
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(REPO_INFO);
    render(<GitWorktreeList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Path"), "../new-wt");
    await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
    await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("create_git_worktree", {
        folder: "/repo",
        path: "../new-wt",
        branch: "feature-new",
      }),
    );
    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());
  });

  it("calls onChanged after a successful create, so a parent can refresh a stale worktree count", async () => {
    mockInvoke
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(REPO_INFO);
    const onChanged = vi.fn();
    render(<GitWorktreeList folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Path"), "../new-wt");
    await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
    await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("routes create through the remote command when remoteHost is set", async () => {
    mockInvoke
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(REPO_INFO);
    render(<GitWorktreeList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Path"), "../new-wt");
    await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
    await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("create_remote_git_worktree", {
        folder: "/repo",
        path: "../new-wt",
        branch: "feature-new",
        host: "dev.example.com",
      }),
    );
  });

  it("surfaces a failed create as a toast error", async () => {
    mockInvoke
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] })
      .mockRejectedValueOnce({ code: "git_error", message: "branch already checked out" });
    render(<GitWorktreeList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Path"), "../new-wt");
    await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
    await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("branch already checked out"));
  });

  it("asks for confirmation before removing, and does nothing on cancel", async () => {
    mockInvoke.mockResolvedValue(REPO_INFO);
    render(<GitWorktreeList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    within(dialog).getByText("Remove worktree?");

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mockInvoke).not.toHaveBeenCalledWith("remove_git_worktree", expect.anything());
  });

  it("removes a worktree via remove_git_worktree after confirmation, then refreshes", async () => {
    mockInvoke
      .mockResolvedValueOnce(REPO_INFO)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    render(<GitWorktreeList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remove_git_worktree", {
        folder: "/repo",
        worktreePath: "/repo-wt-a",
      }),
    );
  });

  it("calls onChanged after a successful remove, so a parent can refresh a stale worktree count", async () => {
    mockInvoke
      .mockResolvedValueOnce(REPO_INFO)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    const onChanged = vi.fn();
    render(<GitWorktreeList folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("routes remove through the remote command when remoteHost is set", async () => {
    mockInvoke
      .mockResolvedValueOnce(REPO_INFO)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    render(<GitWorktreeList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("remove_remote_git_worktree", {
        folder: "/repo",
        worktreePath: "/repo-wt-a",
        host: "dev.example.com",
      }),
    );
  });

  it("surfaces a dirty-worktree removal block as a toast error rather than proceeding silently", async () => {
    mockInvoke.mockResolvedValueOnce(REPO_INFO).mockRejectedValueOnce({
      code: "git_error",
      message: "worktree has uncommitted changes",
    });
    render(<GitWorktreeList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("/repo-wt-a")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("worktree has uncommitted changes"));
  });
});
