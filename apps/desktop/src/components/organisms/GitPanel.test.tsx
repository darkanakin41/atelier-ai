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
const A_REPO = { isRepo: true, branch: "main", dirtyCount: 0, worktrees: [], repoPrefix: "" };

function section(title: string) {
  return screen.getByRole("button", { name: new RegExp(`^${title}`) });
}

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
    expect(screen.getByText(/git init/)).toBeInTheDocument();
    expect(screen.queryByText("Branches")).not.toBeInTheDocument();
  });

  it("shows ahead/behind counts in the header once the sync status has loaded", async () => {
    mockInvokeByCommand({
      read_git_repo_info: A_REPO,
      list_git_branches: [],
      read_git_sync_status: { hasUpstream: true, ahead: 2, behind: 1 },
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getAllByTitle("2 commits ahead of upstream")).toHaveLength(2));
    expect(screen.getAllByTitle("1 commit behind upstream")).toHaveLength(2);
  });

  it("shows ahead/behind in the header even while the Sync section is collapsed", async () => {
    useSettings.setState({
      layout: { ...useSettings.getState().layout, gitPanelSectionsCollapsedByWorkspace: { "ws-1": { sync: true } } },
    });
    mockInvokeByCommand({
      read_git_repo_info: A_REPO,
      list_git_branches: [],
      read_git_sync_status: { hasUpstream: true, ahead: 2, behind: 0 },
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByTitle("2 commits ahead of upstream")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Push" })).not.toBeInTheDocument();
  });

  it("re-reads repo info and ahead/behind when the parent bumps refreshToken", async () => {
    let ahead = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_repo_info") return Promise.resolve(A_REPO);
      if (cmd === "read_git_sync_status") return Promise.resolve({ hasUpstream: true, ahead, behind: 0 });
      return Promise.resolve([]);
    });
    const { rerender } = render(<GitPanel folder="/home/user/project" workspaceId="ws-1" refreshToken={0} />);
    await waitFor(() => expect(screen.getByText("Up to date with upstream")).toBeInTheDocument());

    ahead = 1;
    rerender(<GitPanel folder="/home/user/project" workspaceId="ws-1" refreshToken={1} />);

    await waitFor(() => expect(screen.getAllByTitle("1 commit ahead of upstream")).toHaveLength(2));
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "read_git_repo_info")).toHaveLength(2);
  });

  it("shows no ahead/behind chips in the header without an upstream", async () => {
    mockInvokeByCommand({
      read_git_repo_info: A_REPO,
      list_git_branches: [],
      read_git_sync_status: { hasUpstream: false, ahead: 0, behind: 0 },
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("No upstream configured.")).toBeInTheDocument());
    expect(screen.queryByTitle(/ahead of upstream/)).not.toBeInTheDocument();
  });

  it("passes the repo info's worktrees down instead of the worktree list re-fetching them", async () => {
    useSettings.setState({
      layout: { ...useSettings.getState().layout, gitPanelSectionsCollapsedByWorkspace: { "ws-1": { worktrees: false } } },
    });
    mockInvokeByCommand({
      read_git_repo_info: { ...A_REPO, worktrees: [{ path: "/repo-2", branch: "feature/x", isMain: false }] },
      list_git_branches: [],
    });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("/repo-2")).toBeInTheDocument());
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === "read_git_repo_info")).toHaveLength(1);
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
    let repoInfoCalls = 0;
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd !== "read_git_repo_info") return Promise.resolve([]);
      return ++repoInfoCalls === 1 ? Promise.reject(new Error("boom")) : Promise.resolve(A_REPO);
    });
    renderWithTooltip(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
  });

  it("renders the Sync/Branches/Commits/Graph/Rebase/Stash/Worktrees sections, with only Sync and Branches expanded by default", async () => {
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    expect(screen.getByText("Sync")).toBeInTheDocument();
    expect(screen.getByText("Commits")).toBeInTheDocument();
    expect(screen.getByText("Graph")).toBeInTheDocument();
    expect(screen.getByText("Rebase")).toBeInTheDocument();
    expect(screen.getByText("Stash")).toBeInTheDocument();
    expect(screen.getByText("Worktrees")).toBeInTheDocument();
    expect(section("Sync")).toHaveAttribute("aria-expanded", "true");
    expect(section("Branches")).toHaveAttribute("aria-expanded", "true");
    expect(section("Commits")).toHaveAttribute("aria-expanded", "false");
    expect(section("Graph")).toHaveAttribute("aria-expanded", "false");
    expect(section("Rebase")).toHaveAttribute("aria-expanded", "false");
    expect(section("Stash")).toHaveAttribute("aria-expanded", "false");
    expect(section("Worktrees")).toHaveAttribute("aria-expanded", "false");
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
        worktrees: [{ path: "/repo-2", branch: "feature/x", isMain: false }],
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

    await user.click(section("Commits"));
    await user.click(section("Branches"));

    expect(section("Commits")).toHaveAttribute("aria-expanded", "true");
    expect(section("Branches")).toHaveAttribute("aria-expanded", "false");
    expect(useSettings.getState().layout.gitPanelSectionsCollapsedByWorkspace["ws-1"]).toEqual({
      commits: false,
      branches: true,
    });
  });

  it("restores previously expanded sections for a workspace on remount", async () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        gitPanelSectionsCollapsedByWorkspace: { "ws-1": { branches: true, commits: false } },
      },
    });
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-1" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());

    expect(section("Branches")).toHaveAttribute("aria-expanded", "false");
    expect(section("Commits")).toHaveAttribute("aria-expanded", "true");
    expect(section("Sync")).toHaveAttribute("aria-expanded", "true");
  });

  it("does not leak one workspace's section state into another", async () => {
    useSettings.setState({
      layout: {
        ...useSettings.getState().layout,
        gitPanelSectionsCollapsedByWorkspace: { "ws-1": { branches: true } },
      },
    });
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" workspaceId="ws-2" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());

    expect(section("Branches")).toHaveAttribute("aria-expanded", "true");
  });

  it("marks the ahead/behind counts unknown in the header when they can't be read", async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === "read_git_repo_info") return Promise.resolve(A_REPO);
      if (cmd === "read_git_sync_status") return Promise.reject(new Error("boom"));
      return Promise.resolve([]);
    });
    renderWithTooltip(<GitPanel folder="/repo" workspaceId="ws-1" />);
    expect(await screen.findByRole("img", { name: "Couldn't read ahead/behind counts" })).toBeInTheDocument();
  });
});
