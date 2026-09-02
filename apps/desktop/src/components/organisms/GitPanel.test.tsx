import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { GitPanel } from "./GitPanel";

const NOT_A_REPO = { isRepo: false, branch: null, dirtyCount: 0, worktrees: [] };
const A_REPO = { isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] };

function mockInvokeByCommand(handlers: Record<string, unknown>) {
  mockInvoke.mockImplementation((cmd: string) => Promise.resolve(handlers[cmd]));
}

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("GitPanel", () => {
  it("renders nothing for a non-repo workspace", async () => {
    mockInvokeByCommand({ read_git_repo_info: NOT_A_REPO });
    const { container } = render(<GitPanel folder="/home/user/project" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/home/user/project" }),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing while the repo check is still pending", () => {
    mockInvoke.mockReturnValue(new Promise(() => {}));
    const { container } = render(<GitPanel folder="/home/user/project" />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the repo check fails", async () => {
    mockInvoke.mockRejectedValue(new Error("boom"));
    const { container } = render(<GitPanel folder="/home/user/project" />);
    await waitFor(() => expect(mockInvoke).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("renders the Branches/Commits/Worktrees sections for a repo workspace", async () => {
    mockInvokeByCommand({ read_git_repo_info: A_REPO, list_git_branches: [] });
    render(<GitPanel folder="/home/user/project" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    expect(screen.getByText("Commits")).toBeInTheDocument();
    expect(screen.getByText("Worktrees")).toBeInTheDocument();
  });

  it("probes the remote host for repo detection instead of the local filesystem", async () => {
    mockInvokeByCommand({ read_remote_git_repo_info: A_REPO, list_remote_git_branches: [] });
    render(<GitPanel folder="/home/user/project" remoteHost="dev.example.com" />);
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
    const { rerender } = render(<GitPanel folder="/home/user/project" remoteHost="dev.example.com" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_remote_git_repo_info", {
        folder: "/home/user/project",
        host: "dev.example.com",
      }),
    );

    rerender(<GitPanel folder="/home/user/project" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/home/user/project" }),
    );
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
  });
});
