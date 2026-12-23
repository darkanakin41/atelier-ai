import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";

const { mockInvoke, mockToastError, mockWorkspacesState, mockAddFolder } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
  mockAddFolder: vi.fn(),
  mockWorkspacesState: {
    workspaces: [] as unknown[],
    layouts: {} as Record<string, unknown>,
    create: vi.fn(),
    open: vi.fn(),
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => mockWorkspacesState } }));
vi.mock("@/store/projects", () => ({ useProjects: { getState: () => ({ projects: [], addFolder: mockAddFolder }) } }));

import { GitBranchList } from "./GitBranchList";
import type { GitWorktreeInfo } from "@/lib/gitRepoInfo";

const BRANCHES = [
  { name: "main", isRemote: false, isCurrent: true },
  { name: "feature-x", isRemote: false, isCurrent: false },
  { name: "origin/feature-y", isRemote: true, isCurrent: false },
];

async function checkOut(name: string) {
  await userEvent.click(screen.getByRole("button", { name }));
  await userEvent.click(screen.getByRole("button", { name: "Check out" }));
}

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
  mockAddFolder.mockReset().mockResolvedValue(undefined);
  mockWorkspacesState.workspaces = [{ id: "ws-1", name: "web", folder: "/repo", agentId: "claude", projectId: "p1" }];
  mockWorkspacesState.layouts = {};
  mockWorkspacesState.create.mockReset().mockResolvedValue("ws-new");
  mockWorkspacesState.open.mockReset();
});

describe("GitBranchList", () => {
  it("renders each branch and marks the current one", async () => {
    mockInvoke.mockResolvedValue(BRANCHES);
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);

    await waitFor(() => expect(screen.getByText(/main/)).toBeInTheDocument());
    expect(screen.getByText(/main/).textContent).toContain("*");
    expect(screen.getByText("feature-x")).toBeInTheDocument();
    expect(screen.getByText("origin/feature-y")).toBeInTheDocument();
  });

  it("renders a placeholder when there are no branches", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("shows a visible error state rather than an empty list when the branch load fails", async () => {
    mockInvoke.mockRejectedValue(new Error("ssh timed out"));
    renderWithTooltip(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());
    expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("retries the branch load from the error state via the Retry action", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("ssh timed out")).mockResolvedValueOnce(BRANCHES);
    renderWithTooltip(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText(/main/)).toBeInTheDocument());
  });

  it("checks out a non-current branch via checkout_git_branch, then refreshes the list", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(BRANCHES);
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await checkOut("feature-x");

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("checkout_git_branch", { folder: "/repo", branch: "feature-x" }),
    );
  });

  it("calls onChanged after a successful checkout, so a parent can refresh stale repo info", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(BRANCHES);
    const onChanged = vi.fn();
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await checkOut("feature-x");

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("does not call onChanged when the checkout fails", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockRejectedValueOnce(new Error("conflict"));
    const onChanged = vi.fn();
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await checkOut("feature-x");

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("routes through the remote checkout command when remoteHost is set", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(BRANCHES);
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await checkOut("feature-x");

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("checkout_remote_git_branch", {
        folder: "/repo",
        branch: "feature-x",
        host: "dev.example.com",
      }),
    );
  });

  it("cannot select or check out the current branch", async () => {
    mockInvoke.mockResolvedValue(BRANCHES);
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/main/)).toBeInTheDocument());

    await userEvent.click(screen.getByText(/main/));

    expect(screen.getByRole("button", { name: "* main" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Check out" })).not.toBeInTheDocument();
  });

  it("surfaces a rejected checkout as a toast error instead of failing silently", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockRejectedValueOnce({
      code: "git_error",
      message: "dirty working tree conflicts with feature-x",
    });
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await checkOut("feature-x");

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("dirty working tree conflicts with feature-x"),
    );
  });

  it("only selects a branch on click, Enter or Space, then checks out from the keyboard with its button", async () => {
    mockInvoke.mockResolvedValue(BRANCHES);
    render(<GitBranchList workspaceId="ws-1" repoPrefix="" worktrees={[]} folder="/repo" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());
    const local = screen.getByRole("button", { name: "feature-x" });
    const remote = screen.getByRole("button", { name: "origin/feature-y" });

    await userEvent.click(remote);
    expect(remote).toHaveAttribute("aria-pressed", "true");
    local.focus();
    await userEvent.keyboard("{Enter}");
    expect(local).toHaveAttribute("aria-pressed", "true");
    expect(remote).toHaveAttribute("aria-pressed", "false");
    await userEvent.keyboard(" ");
    expect(mockInvoke).not.toHaveBeenCalledWith("checkout_git_branch", expect.anything());

    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Check out" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("checkout_git_branch", { folder: "/repo", branch: "feature-x" }),
    );
  });

  describe("while an agent works in the folder", () => {
    beforeEach(() => {
      mockWorkspacesState.workspaces.push({ id: "ws-2", name: "api", folder: "/repo/api" });
      mockWorkspacesState.layouts = { "ws-2": { root: { type: "leaf", session: { kind: "agent", status: "working" } } } };
      mockInvoke.mockImplementation((cmd: string) => Promise.resolve(cmd === "list_git_branches" ? BRANCHES : undefined));
    });

    async function askToCheckOut(name: string, worktrees: GitWorktreeInfo[] = []) {
      const onChanged = vi.fn();
      render(<GitBranchList workspaceId="ws-1" repoPrefix="web/" worktrees={worktrees} folder="/repo/web" onChanged={onChanged} />);
      await waitFor(() => expect(screen.getByText(name)).toBeInTheDocument());
      await checkOut(name);
      expect(await screen.findByRole("alertdialog")).toHaveTextContent("1 agent is working in this folder (api).");
      return onChanged;
    }

    it("leaves the branch alone when cancelled", async () => {
      await askToCheckOut("feature-x");
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(mockInvoke).not.toHaveBeenCalledWith("checkout_git_branch", expect.anything());
    });

    it("checks out once confirmed", async () => {
      await askToCheckOut("feature-x");
      await userEvent.click(screen.getByRole("button", { name: "Check out anyway" }));
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("checkout_git_branch", { folder: "/repo/web", branch: "feature-x" }),
      );
    });

    it("opens the branch in a new worktree workspace instead", async () => {
      const onChanged = await askToCheckOut("feature-x");
      await userEvent.click(screen.getByRole("button", { name: "Open in a worktree" }));

      await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new"));
      expect(mockInvoke).toHaveBeenCalledWith("create_git_worktree", { folder: "/repo/web", path: "/repo-feature-x", branch: "feature-x" });
      expect(mockWorkspacesState.create).toHaveBeenCalledWith(
        expect.objectContaining({ folder: "/repo-feature-x", projectId: "p1", agentId: "claude" }),
      );
      expect(onChanged).toHaveBeenCalled();
      expect(mockInvoke).not.toHaveBeenCalledWith("checkout_git_branch", expect.anything());
    });

    it("shows why the worktree could not be created, and lets the user try again", async () => {
      mockInvoke.mockImplementation((cmd: string) =>
        cmd === "create_git_worktree"
          ? Promise.reject({ code: "git_error", message: "'/repo-feature-x' already exists" })
          : Promise.resolve(BRANCHES),
      );
      const onChanged = await askToCheckOut("feature-x");
      await userEvent.click(screen.getByRole("button", { name: "Open in a worktree" }));

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("'/repo-feature-x' already exists"));
      expect(mockWorkspacesState.open).not.toHaveBeenCalled();
      expect(onChanged).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Check out" })).toBeEnabled();
    });

    it("still asks, but offers no worktree, for a branch that already has one", async () => {
      await askToCheckOut("feature-x", [{ path: "/repo-feature-x", branch: "feature-x", isMain: false }]);
      expect(screen.getByRole("button", { name: "Check out anyway" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Open in a worktree" })).not.toBeInTheDocument();
    });

    it("offers no worktree for a remote branch", async () => {
      await askToCheckOut("origin/feature-y");
      expect(screen.queryByRole("button", { name: "Open in a worktree" })).not.toBeInTheDocument();
    });
  });
});
