import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { GitWorktreeInfo } from "@/lib/gitRepoInfo";

const { mockInvoke, mockToastError, mockWorkspacesState, mockProjectsState } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
  mockWorkspacesState: {
    workspaces: [] as { id: string; folder: string; remoteHost?: string; projectId: string }[],
    open: vi.fn(),
    create: vi.fn(),
    addSession: vi.fn(),
  },
  mockProjectsState: {
    projects: [] as { id: string; host?: string; defaultAgentId: string; folders: string[] }[],
    addFolder: vi.fn(),
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));
vi.mock("@/store/workspaces", () => ({ useWorkspaces: { getState: () => mockWorkspacesState } }));
vi.mock("@/store/projects", () => ({ useProjects: { getState: () => mockProjectsState } }));

import { GitWorktreeList } from "./GitWorktreeList";

const WORKTREES: GitWorktreeInfo[] = [
  { path: "/repo-wt-a", branch: "feature-a", isMain: false },
  { path: "/repo-wt-b", branch: null, isMain: false },
];

function renderList(props: Partial<React.ComponentProps<typeof GitWorktreeList>> = {}) {
  return render(<GitWorktreeList folder="/repo" workspaceId="ws-1" worktrees={WORKTREES} repoPrefix="" {...props} />);
}

beforeEach(() => {
  mockInvoke.mockReset().mockResolvedValue(undefined);
  mockToastError.mockReset();
  mockWorkspacesState.workspaces = [{ id: "ws-1", folder: "/repo", projectId: "p1" }];
  mockWorkspacesState.open.mockReset();
  mockWorkspacesState.create.mockReset().mockResolvedValue("ws-new");
  mockWorkspacesState.addSession.mockReset();
  mockProjectsState.projects = [{ id: "p1", defaultAgentId: "claude", folders: ["/repo"] }];
  mockProjectsState.addFolder.mockReset().mockResolvedValue(undefined);
});

describe("GitWorktreeList", () => {
  it("renders each worktree's path and branch from props, without fetching repo info itself", () => {
    renderList();
    expect(screen.getByText("/repo-wt-a")).toBeInTheDocument();
    expect(screen.getByText("feature-a")).toBeInTheDocument();
    expect(screen.getByText("/repo-wt-b")).toBeInTheDocument();
    expect(screen.getByText("(detached)")).toBeInTheDocument();
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("renders a placeholder when there are no worktrees", () => {
    renderList({ worktrees: [] });
    expect(screen.getByText("Nothing here yet.")).toBeInTheDocument();
  });

  it("hides Remove on the main worktree but still offers to open it", () => {
    renderList({ worktrees: [{ path: "/repo-main", branch: "main", isMain: true }] });
    expect(screen.getByText(/main worktree/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open /repo-main as workspace" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch agent in /repo-main" })).toBeInTheDocument();
  });

  describe("create", () => {
    it("derives the path from the branch name", async () => {
      renderList({ worktrees: [] });
      await userEvent.type(screen.getByLabelText("Branch"), "feature/new");
      expect(screen.getByLabelText("Path")).toHaveValue("../repo-feature-new");
    });

    it("keeps a hand-edited path instead of re-deriving it", async () => {
      renderList({ worktrees: [] });
      await userEvent.type(screen.getByLabelText("Branch"), "feat");
      await userEvent.clear(screen.getByLabelText("Path"));
      await userEvent.type(screen.getByLabelText("Path"), "../custom");
      await userEvent.type(screen.getByLabelText("Branch"), "-more");
      expect(screen.getByLabelText("Path")).toHaveValue("../custom");
    });

    it("creates a worktree via create_git_worktree at the derived path (resolved against the folder), then calls onChanged and resets", async () => {
      const onChanged = vi.fn();
      renderList({ worktrees: [], onChanged });
      await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
      await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("create_git_worktree", {
          folder: "/repo",
          path: "/repo-feature-new",
          branch: "feature-new",
        }),
      );
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
      expect(screen.getByLabelText("Branch")).toHaveValue("");
      expect(screen.getByLabelText("Path")).toHaveValue("");
    });

    it("routes create through the remote command when remoteHost is set", async () => {
      renderList({ worktrees: [], remoteHost: "dev.example.com" });
      await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
      await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("create_remote_git_worktree", {
          folder: "/repo",
          path: "/repo-feature-new",
          branch: "feature-new",
          host: "dev.example.com",
        }),
      );
    });

    it("places a subfolder workspace's worktree beside the repo root, not inside the checkout", async () => {
      renderList({ worktrees: [], folder: "/repo/apps/web", repoPrefix: "apps/web/" });
      await userEvent.type(screen.getByLabelText("Branch"), "feat");
      expect(screen.getByLabelText("Path")).toHaveValue("../repo-feat");
      await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("create_git_worktree", { folder: "/repo/apps/web", path: "/repo-feat", branch: "feat" }),
      );
    });

    it("passes a remote ~/ path through unchanged", async () => {
      renderList({ worktrees: [], remoteHost: "box" });
      await userEvent.type(screen.getByLabelText("Branch"), "feat");
      await userEvent.clear(screen.getByLabelText("Path"));
      await userEvent.type(screen.getByLabelText("Path"), "~/wt");
      await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("create_remote_git_worktree", { folder: "/repo", path: "~/wt", branch: "feat", host: "box" }),
      );
    });

    it("refuses a ~ path on this machine, with the reason shown", async () => {
      renderList({ worktrees: [] });
      await userEvent.type(screen.getByLabelText("Branch"), "feat");
      await userEvent.clear(screen.getByLabelText("Path"));
      await userEvent.type(screen.getByLabelText("Path"), "~/wt");
      expect(screen.getByRole("button", { name: "Create worktree" })).toBeDisabled();
      expect(screen.getByText("A ~ path only works on a remote host")).toBeInTheDocument();
    });

    it("surfaces a failed create as a toast error", async () => {
      mockInvoke.mockRejectedValueOnce({ code: "git_error", message: "branch already checked out" });
      renderList({ worktrees: [] });
      await userEvent.type(screen.getByLabelText("Branch"), "feature-new");
      await userEvent.click(screen.getByRole("button", { name: "Create worktree" }));
      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("branch already checked out"));
    });
  });

  describe("remove", () => {
    it("asks for confirmation before removing, and does nothing on cancel", async () => {
      renderList();
      await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
      const dialog = await screen.findByRole("alertdialog");
      within(dialog).getByText("Remove worktree?");
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(mockInvoke).not.toHaveBeenCalledWith("remove_git_worktree", expect.anything());
    });

    it("removes via remove_git_worktree after confirmation, then calls onChanged", async () => {
      const onChanged = vi.fn();
      renderList({ onChanged });
      await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
      const dialog = await screen.findByRole("alertdialog");
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith("remove_git_worktree", { folder: "/repo", worktreePath: "/repo-wt-a" }),
      );
      await waitFor(() => expect(onChanged).toHaveBeenCalled());
    });

    it("routes remove through the remote command when remoteHost is set", async () => {
      renderList({ remoteHost: "dev.example.com" });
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

    it("names the ignored files that go with the folder", async () => {
      mockInvoke.mockResolvedValue({ count: 2, names: [".env.local", "var/"], id: "" });
      renderList({ remoteHost: "box" });
      await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
      const dialog = await screen.findByRole("alertdialog");
      expect(mockInvoke.mock.calls).toEqual([["read_remote_ignored_files", { host: "box", folder: "/repo-wt-a" }]]);
      within(dialog).getByText("2 items that Git ignores are deleted too");
      within(dialog).getByText(".env.local, var/");
    });

    it("says nothing about ignored files when there are none, and says so when they cannot be read", async () => {
      mockInvoke.mockResolvedValueOnce({ count: 0, names: [], id: "" });
      renderList();
      const remove = screen.getAllByRole("button", { name: "Remove" })[0];
      await userEvent.click(remove);
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).queryByText(/Git ignores/)).not.toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      mockInvoke.mockRejectedValueOnce(new Error("offline"));
      await userEvent.click(remove);
      within(await screen.findByRole("alertdialog")).getByText("The files that Git ignores could not be read");
    });

    it("surfaces a dirty-worktree removal block as a toast error", async () => {
      mockInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === "remove_git_worktree") throw { code: "git_error", message: "worktree has uncommitted changes" };
        return { count: 0, names: [], id: "" };
      });
      renderList();
      await userEvent.click(screen.getAllByRole("button", { name: "Remove" })[0]);
      const dialog = await screen.findByRole("alertdialog");
      await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("worktree has uncommitted changes"));
    });
  });

  describe("open as workspace", () => {
    it("switches to an existing workspace on that folder instead of creating one", async () => {
      mockWorkspacesState.workspaces.push({ id: "ws-a", folder: "/repo-wt-a", projectId: "p1" });
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Open /repo-wt-a as workspace" }));
      expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-a");
      expect(mockWorkspacesState.create).not.toHaveBeenCalled();
    });

    it("matches an existing workspace whose folder uses backslashes and a trailing separator", async () => {
      mockWorkspacesState.workspaces.push({ id: "ws-win", folder: "C:\\code\\repo-wt\\", projectId: "p1" });
      renderList({ worktrees: [{ path: "C:/code/repo-wt", branch: "feature", isMain: false }] });
      await userEvent.click(screen.getByRole("button", { name: "Open C:/code/repo-wt as workspace" }));
      expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-win");
      expect(mockWorkspacesState.create).not.toHaveBeenCalled();
    });

    it("ignores further Open clicks (same or another worktree) while one open is in flight", async () => {
      let finishAddFolder: () => void = () => {};
      mockProjectsState.addFolder.mockImplementationOnce(() => new Promise<void>((resolve) => (finishAddFolder = resolve)));
      renderList();
      const open = screen.getByRole("button", { name: "Open /repo-wt-a as workspace" });
      await userEvent.click(open);
      await userEvent.click(open);
      await userEvent.click(screen.getByRole("button", { name: "Open /repo-wt-b as workspace" }));
      expect(mockProjectsState.addFolder).toHaveBeenCalledTimes(1);

      finishAddFolder();
      await waitFor(() => expect(mockWorkspacesState.create).toHaveBeenCalledTimes(1));
    });

    it("does not reuse a workspace on the same path but another host", async () => {
      mockWorkspacesState.workspaces.push({ id: "ws-remote", folder: "/repo-wt-a", remoteHost: "box", projectId: "p1" });
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Open /repo-wt-a as workspace" }));
      await waitFor(() => expect(mockWorkspacesState.create).toHaveBeenCalled());
    });

    it("adds the worktree to this workspace's project, creates a workspace and opens it without starting a session", async () => {
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Open /repo-wt-a as workspace" }));

      await waitFor(() => expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new"));
      expect(mockWorkspacesState.addSession).not.toHaveBeenCalled();
      expect(mockProjectsState.addFolder).toHaveBeenCalledWith("p1", "/repo-wt-a");
      expect(mockWorkspacesState.create).toHaveBeenCalledWith({
        name: "feature-a",
        folder: "/repo-wt-a",
        agentId: "claude",
        remoteHost: undefined,
        projectId: "p1",
      });
      expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new");
    });

    it("Launch creates the workspace and starts an agent session in it", async () => {
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Launch agent in /repo-wt-a" }));
      await waitFor(() => expect(mockWorkspacesState.addSession).toHaveBeenCalledWith("ws-new"));
      expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-new");
    });

    it("Launch on a worktree that already has a workspace starts a session there", async () => {
      mockWorkspacesState.workspaces.push({ id: "ws-a", folder: "/repo-wt-a", projectId: "p1" });
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Launch agent in /repo-wt-a" }));
      expect(mockWorkspacesState.open).toHaveBeenCalledWith("ws-a");
      expect(mockWorkspacesState.addSession).toHaveBeenCalledWith("ws-a");
      expect(mockWorkspacesState.create).not.toHaveBeenCalled();
    });

    it("disables Open and Launch on a row while its open is in flight", async () => {
      let finishAddFolder: () => void = () => {};
      mockProjectsState.addFolder.mockImplementationOnce(() => new Promise<void>((resolve) => (finishAddFolder = resolve)));
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Launch agent in /repo-wt-a" }));
      expect(screen.getByRole("button", { name: "Launch agent in /repo-wt-a" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Open /repo-wt-a as workspace" })).toBeDisabled();
      finishAddFolder();
      await waitFor(() => expect(screen.getByRole("button", { name: "Launch agent in /repo-wt-a" })).toBeEnabled());
    });

    it("surfaces a failed workspace creation as a toast error", async () => {
      mockWorkspacesState.create.mockRejectedValueOnce(new Error("disk full"));
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Open /repo-wt-a as workspace" }));
      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("disk full"));
      expect(mockWorkspacesState.open).not.toHaveBeenCalled();
    });

    it("reports a missing project instead of creating an orphan workspace", async () => {
      mockProjectsState.projects = [];
      renderList();
      await userEvent.click(screen.getByRole("button", { name: "Open /repo-wt-a as workspace" }));
      expect(mockToastError).toHaveBeenCalledWith("Couldn't find this workspace's project");
      expect(mockWorkspacesState.create).not.toHaveBeenCalled();
    });
  });
});
