import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";

const { mockInvoke, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { ConflictResolutionPanel } from "./ConflictResolutionPanel";

const RESOLVABLE_FILE = {
  path: "a.txt",
  resolvable: true,
  reason: null,
  hunks: [{ id: "0", ours: "our line", theirs: "their line" }],
};

const UNRESOLVABLE_FILE = {
  path: "b.bin",
  resolvable: false,
  reason: "This is a binary file conflict — pick-a-side can't represent it. Resolve it from a terminal.",
  hunks: [],
};

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
});

describe("ConflictResolutionPanel", () => {
  it("lists conflicting files and their hunks side by side", async () => {
    mockInvoke.mockResolvedValue([RESOLVABLE_FILE]);
    render(<ConflictResolutionPanel folder="/repo" />);

    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
    expect(screen.getByText("our line")).toBeInTheDocument();
    expect(screen.getByText("their line")).toBeInTheDocument();
    expect(mockInvoke).toHaveBeenCalledWith("list_git_conflicts", { folder: "/repo" });
  });

  it("shows a placeholder when there are no conflicts", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<ConflictResolutionPanel folder="/repo" />);
    await waitFor(() => expect(screen.getByText("No conflicts to resolve.")).toBeInTheDocument());
  });

  it("calls onResolved on the very first load when the underlying operation landed no conflicts at all", async () => {
    // e.g. a clean, conflict-free merge — the caller must not be left stuck
    // waiting for a resolution that was never needed.
    mockInvoke.mockResolvedValue([]);
    const onResolved = vi.fn();
    render(<ConflictResolutionPanel folder="/repo" onResolved={onResolved} />);
    await waitFor(() => expect(screen.getByText("No conflicts to resolve.")).toBeInTheDocument());
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
  });

  it("does not call onResolved and keeps the current list when a post-apply refresh fails", async () => {
    mockInvoke
      .mockResolvedValueOnce([RESOLVABLE_FILE])
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce({ code: "ssh_error", message: "connection lost" });
    const onResolved = vi.fn();
    render(<ConflictResolutionPanel folder="/repo" onResolved={onResolved} />);
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("connection lost"));
    expect(screen.getByText("a.txt")).toBeInTheDocument();
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("applies a hunk's side via resolve_git_conflict_hunk, then refreshes", async () => {
    mockInvoke.mockResolvedValueOnce([RESOLVABLE_FILE]).mockResolvedValueOnce(true).mockResolvedValueOnce([]);
    render(<ConflictResolutionPanel folder="/repo" />);
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("resolve_git_conflict_hunk", {
        folder: "/repo",
        path: "a.txt",
        hunkId: "0",
        side: "ours",
      }),
    );
  });

  it("routes through the remote command when remoteHost is set", async () => {
    mockInvoke.mockResolvedValueOnce([RESOLVABLE_FILE]).mockResolvedValueOnce(true).mockResolvedValueOnce([]);
    render(<ConflictResolutionPanel folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use theirs" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("resolve_remote_git_conflict_hunk", {
        folder: "/repo",
        path: "a.txt",
        hunkId: "0",
        side: "theirs",
        host: "dev.example.com",
      }),
    );
  });

  it("removes a file from the active list once fully resolved, and calls onResolved once none remain", async () => {
    mockInvoke.mockResolvedValueOnce([RESOLVABLE_FILE]).mockResolvedValueOnce(true).mockResolvedValueOnce([]);
    const onResolved = vi.fn();
    render(<ConflictResolutionPanel folder="/repo" onResolved={onResolved} />);
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    await waitFor(() => expect(screen.queryByText("a.txt")).not.toBeInTheDocument());
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
  });

  it("does not call onResolved while a hunk is still unresolved", async () => {
    const twoHunkFile = {
      ...RESOLVABLE_FILE,
      hunks: [
        { id: "0", ours: "a1", theirs: "b1" },
        { id: "5", ours: "a2", theirs: "b2" },
      ],
    };
    const oneHunkLeft = { ...twoHunkFile, hunks: [{ id: "0", ours: "a2", theirs: "b2" }] };
    mockInvoke.mockResolvedValueOnce([twoHunkFile]).mockResolvedValueOnce(false).mockResolvedValueOnce([oneHunkLeft]);
    const onResolved = vi.fn();
    render(<ConflictResolutionPanel folder="/repo" onResolved={onResolved} />);
    await waitFor(() => expect(screen.getByText("a1")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Use ours" })[0]);

    await waitFor(() => expect(screen.getByText("a2")).toBeInTheDocument());
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("surfaces a failed hunk application as a toast error", async () => {
    mockInvoke.mockResolvedValueOnce([RESOLVABLE_FILE]).mockRejectedValueOnce({ code: "parse_error", message: "hunk not found" });
    render(<ConflictResolutionPanel folder="/repo" />);
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("hunk not found"));
  });

  it("reports an unresolvable conflict with its reason instead of hunks, and offers Abort", async () => {
    mockInvoke.mockResolvedValue([UNRESOLVABLE_FILE]);
    const onAbort = vi.fn();
    render(<ConflictResolutionPanel folder="/repo" onAbort={onAbort} />);

    await waitFor(() => expect(screen.getByText("b.bin")).toBeInTheDocument());
    expect(screen.getByText(UNRESOLVABLE_FILE.reason)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use ours" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Abort" }));
    expect(onAbort).toHaveBeenCalled();
  });

  it("does not offer Abort when no onAbort callback is given", async () => {
    mockInvoke.mockResolvedValue([UNRESOLVABLE_FILE]);
    render(<ConflictResolutionPanel folder="/repo" />);
    await waitFor(() => expect(screen.getByText("b.bin")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Abort" })).not.toBeInTheDocument();
  });

  it("never calls onResolved while an unresolvable file remains, even if resolvable files clear", async () => {
    const mixed = [RESOLVABLE_FILE, UNRESOLVABLE_FILE];
    mockInvoke.mockResolvedValueOnce(mixed).mockResolvedValueOnce(true).mockResolvedValueOnce([UNRESOLVABLE_FILE]);
    const onResolved = vi.fn();
    render(<ConflictResolutionPanel folder="/repo" onResolved={onResolved} />);
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));

    await waitFor(() => expect(screen.queryByText("a.txt")).not.toBeInTheDocument());
    expect(screen.getByText("b.bin")).toBeInTheDocument();
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("shows an error, and never reports the conflicts as resolved, when the first load fails", async () => {
    mockInvoke.mockRejectedValueOnce({ code: "ssh_error", message: "connection lost" }).mockResolvedValue([RESOLVABLE_FILE]);
    const onResolved = vi.fn();
    renderWithTooltip(<ConflictResolutionPanel folder="/repo" onResolved={onResolved} />);
    await waitFor(() => expect(screen.getByText("Couldn't load conflicts — connection lost")).toBeInTheDocument());
    expect(onResolved).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("a.txt")).toBeInTheDocument());
    expect(onResolved).not.toHaveBeenCalled();
  });
});
