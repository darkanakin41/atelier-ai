import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithTooltip } from "@/test/renderWithProviders";

const { mockInvoke, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { GitBranchList } from "./GitBranchList";

const BRANCHES = [
  { name: "main", isRemote: false, isCurrent: true },
  { name: "feature-x", isRemote: false, isCurrent: false },
  { name: "origin/feature-y", isRemote: true, isCurrent: false },
];

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
});

describe("GitBranchList", () => {
  it("renders each branch and marks the current one", async () => {
    mockInvoke.mockResolvedValue(BRANCHES);
    render(<GitBranchList folder="/repo" />);

    await waitFor(() => expect(screen.getByText(/main/)).toBeInTheDocument());
    expect(screen.getByText(/main/).textContent).toContain("*");
    expect(screen.getByText("feature-x")).toBeInTheDocument();
    expect(screen.getByText("origin/feature-y")).toBeInTheDocument();
  });

  it("renders a placeholder when there are no branches", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<GitBranchList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("shows a visible error state rather than an empty list when the branch load fails", async () => {
    mockInvoke.mockRejectedValue(new Error("ssh timed out"));
    renderWithTooltip(<GitBranchList folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());
    expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it("retries the branch load from the error state via the Retry action", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("ssh timed out")).mockResolvedValueOnce(BRANCHES);
    renderWithTooltip(<GitBranchList folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/Couldn't load/)).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByText(/main/)).toBeInTheDocument());
  });

  it("checks out a non-current branch via checkout_git_branch, then refreshes the list", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(BRANCHES);
    render(<GitBranchList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await userEvent.click(screen.getByText("feature-x"));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("checkout_git_branch", { folder: "/repo", branch: "feature-x" }),
    );
  });

  it("calls onCheckedOut after a successful checkout, so a parent can refresh stale repo info", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(BRANCHES);
    const onCheckedOut = vi.fn();
    render(<GitBranchList folder="/repo" onCheckedOut={onCheckedOut} />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await userEvent.click(screen.getByText("feature-x"));

    await waitFor(() => expect(onCheckedOut).toHaveBeenCalled());
  });

  it("does not call onCheckedOut when the checkout fails", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockRejectedValueOnce(new Error("conflict"));
    const onCheckedOut = vi.fn();
    render(<GitBranchList folder="/repo" onCheckedOut={onCheckedOut} />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await userEvent.click(screen.getByText("feature-x"));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(onCheckedOut).not.toHaveBeenCalled();
  });

  it("routes through the remote checkout command when remoteHost is set", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(BRANCHES);
    render(<GitBranchList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await userEvent.click(screen.getByText("feature-x"));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("checkout_remote_git_branch", {
        folder: "/repo",
        branch: "feature-x",
        host: "dev.example.com",
      }),
    );
  });

  it("does not trigger a checkout when clicking the current branch", async () => {
    mockInvoke.mockResolvedValue(BRANCHES);
    render(<GitBranchList folder="/repo" />);
    await waitFor(() => expect(screen.getByText(/main/)).toBeInTheDocument());

    await userEvent.click(screen.getByText(/main/));

    expect(mockInvoke).not.toHaveBeenCalledWith("checkout_git_branch", expect.anything());
  });

  it("surfaces a rejected checkout as a toast error instead of failing silently", async () => {
    mockInvoke.mockResolvedValueOnce(BRANCHES).mockRejectedValueOnce({
      code: "git_error",
      message: "dirty working tree conflicts with feature-x",
    });
    render(<GitBranchList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("feature-x")).toBeInTheDocument());

    await userEvent.click(screen.getByText("feature-x"));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("dirty working tree conflicts with feature-x"),
    );
  });
});
