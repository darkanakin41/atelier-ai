import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

const { mockInvoke } = vi.hoisted(() => ({ mockInvoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));

import { GitPanel } from "./GitPanel";

beforeEach(() => {
  mockInvoke.mockReset();
});

describe("GitPanel", () => {
  it("renders nothing for a non-repo workspace", async () => {
    mockInvoke.mockResolvedValue({ isRepo: false, branch: null, dirtyCount: 0, worktrees: [] });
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
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    render(<GitPanel folder="/home/user/project" />);
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
    expect(screen.getByText("Commits")).toBeInTheDocument();
    expect(screen.getByText("Worktrees")).toBeInTheDocument();
  });

  it("renders nothing for a remote workspace, without probing the local filesystem", async () => {
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    const { container } = render(<GitPanel folder="/home/user/project" remoteHost="dev.example.com" />);
    // Give any wrongly-fired probe a tick to resolve before asserting it didn't.
    await Promise.resolve();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("re-probes when switching from a remote workspace back to a local one", async () => {
    mockInvoke.mockResolvedValue({ isRepo: true, branch: "main", dirtyCount: 0, worktrees: [] });
    const { rerender } = render(<GitPanel folder="/home/user/project" remoteHost="dev.example.com" />);
    await Promise.resolve();
    expect(mockInvoke).not.toHaveBeenCalled();

    rerender(<GitPanel folder="/home/user/project" />);
    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("read_git_repo_info", { folder: "/home/user/project" }),
    );
    await waitFor(() => expect(screen.getByText("Branches")).toBeInTheDocument());
  });
});
