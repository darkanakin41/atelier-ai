import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { useSettings } from "@/store/settings";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    get = vi.fn();
    set = vi.fn();
    save = vi.fn();
  },
}));

import { GitPanel } from "./GitPanel";

const NOT_A_REPO = { isRepo: false, branch: null, dirtyCount: 0, worktrees: [] };
const A_REPO = { isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] };

function mockInvokeByCommand(handlers: Record<string, unknown>) {
  mockInvoke.mockImplementation((cmd: string) => Promise.resolve(handlers[cmd]));
}

beforeEach(() => {
  mockInvoke.mockReset();
  useSettings.setState({
    layout: { ...useSettings.getState().layout, gitPanelSectionsCollapsedByWorkspace: {} },
  });
});

describe("GitPanel", () => {
  it("shows a not-a-repo message for a non-repo workspace", async () => {
    mockInvokeByCommand({ read_git_repo_info: NOT_A_REPO });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/home/user/project" }),
    );
    expect(screen.getByText("Not a git repository.")).toBeInTheDocument();
    expect(screen.queryByText("Branches")).not.toBeInTheDocument();
  });

  it("shows a loading state while the repo check is still pending", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows a visible error state when the repo check fails (distinct from a confirmed non-repo)", async () => {
    mockInvoke.mockRejectedValue(new Error("boom"));
    renderWithTooltip(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());
    expect(screen.queryByText("Not a git repository.")).not.toBeInTheDocument();
  });

  it("retries the repo check from the error state via the Retry action", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(A_REPO).mockResolvedValue([]);
    renderWithTooltip(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
  });

  it("renders the Sync/Branches/Commits/Graph/Rebase/Stash/Worktrees sections, collapsed by default, for a repo workspace", async () => {
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    expect(screen.getByText("Sync")).toBeInTheDocument();
    expect(screen.getByText("Commits")).toBeInTheDocument();
    expect(screen.getByText("Graph")).toBeInTheDocument();
    expect(screen.getByText("Rebase")).toBeInTheDocument();
    expect(screen.getByText("Stash")).toBeInTheDocument();
    expect(screen.getByText("Worktrees")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Branches/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Commits/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Graph/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Rebase/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Stash/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /Worktrees/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("always shows the current branch, independent of the collapsed Branches section", async () => {
    mockInvokeByCommand({
      read_git_repo_info: { isRepo: true, branch: "feature/foo", dirtyCount: 3, worktrees: [] },
      list_git_branches: [],
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByTitle("Current branch: feature/foo")).toBeInTheDocument());
    expect(screen.getByTitle("3 uncommitted files")).toBeInTheDocument();
  });

  it("uses singular wording for exactly one uncommitted file", async () => {
    mockInvokeByCommand({
      read_git_repo_info: { isRepo: true, branch: "main", dirtyCount: 1, worktrees: [] },
      list_git_branches: [],
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByTitle("1 uncommitted file")).toBeInTheDocument());
  });

  it("omits the branch and dirty-count chips when there is nothing to show", async () => {
    mockInvokeByCommand({
      read_git_repo_info: { isRepo: true, branch: null, dirtyCount: 0, worktrees: [] },
      list_git_branches: [],
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    expect(screen.queryByTitle(/Current branch/)).not.toBeInTheDocument();
    expect(screen.queryByTitle(/uncommitted/)).not.toBeInTheDocument();
  });

  it("shows the worktree count as a summary when there are worktrees", async () => {
    mockInvokeByCommand({
      read_git_repo_info: {
        isRepo: true,
        branch: "main",
        dirtyCount: 0,
        worktrees: [{ path: "/repo-2", branch: "feature/x" }],
      },
      list_git_branches: [],
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Worktrees")).toBeInTheDocument());
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("probes the remote host for repo detection instead of the local filesystem", async () => {
    mockInvokeByCommand({ read_remote_git_repo_info: A_REPO, list_remote_git_branches: [] });
    render(<GitPanel folder="/home/user/project" remoteHost="dev.example.com" workspaceId="ws-1" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_repo_info", {
        folder: "/home/user/project",
        host: "dev.example.com",
      }),
    );
    expect(mockInvoke).not.toHaveBeenCalledWith("read_git_repo_info", expect.anything());
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
  });

  it("re-probes with the local command when switching from a remote workspace back to a local one", async () => {
    mockInvokeByCommand({
      read_remote_git_repo_info: NOT_A_REPO,
      read_git_repo_info: A_REPO,
      list_git_branches: [],
    });
    const { rerender } = render(<GitPanel folder="/home/user/project" remoteHost="dev.example.com" workspaceId="ws-1" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_repo_info", {
        folder: "/home/user/project",
        host: "dev.example.com",
      }),
    );

    rerender(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/home/user/project" }),
    );
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
  });

  it("persists an expanded section's state per-workspace, keyed by section id", async () => {
    const user = userEvent.setup();
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());

    await user.click(screen.getByRole("button", { name: /Branches/ }));

    expect(screen.getByRole("button", { name: /Branches/ })).toHaveAttribute("aria-expanded", "true");
    expect(useSettings.getState().layout.gitPanelSectionsCollapsedByWorkspace["ws-1"]).toEqual({
      branches: false,
    });
  });

  it("restores previously expanded sections for a workspace on remount", async () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        gitPanelSectionsCollapsedByWorkspace: { "ws-1": { branches: false } },
      },
    });
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());

    expect(screen.getByRole("button", { name: /Branches/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /Sync/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("does not leak one workspace's section state into another", async () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        gitPanelSectionsCollapsedByWorkspace: { "ws-1": { branches: false } },
      },
    });
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-2" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());

    expect(screen.getByRole("button", { name: /Branches/ })).toHaveAttribute("aria-expanded", "false");
  });
});
