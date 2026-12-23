import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { renderWithTooltip } from "@/test/renderWithProviders";
import userEvent from "@testing-library/user-event";

const { mockInvoke, mockToastError } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockToastError: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { GitStashList } from "./GitStashList";

const STASHES = [
  { index: 0, message: "On main: wip work" },
  { index: 1, message: "WIP on main: 1234567 older" },
];

beforeEach(() => {
  mockInvoke.mockReset();
  mockToastError.mockReset();
});

describe("GitStashList", () => {
  it("renders each stash's message and selector", async () => {
    mockInvoke.mockResolvedValue(STASHES);
    render(<GitStashList folder="/repo" />);

    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());
    expect(screen.getByText("stash@{0}")).toBeInTheDocument();
    expect(screen.getByText("WIP on main: 1234567 older")).toBeInTheDocument();
    expect(screen.getByText("stash@{1}")).toBeInTheDocument();
  });

  it("renders a placeholder when there are no stashes", async () => {
    mockInvoke.mockResolvedValue([]);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());
  });

  it("never shows a previous folder's stashes once their load settles late", async () => {
    let settleOld: (stashes: unknown) => void = () => {};
    mockInvoke.mockImplementation((_cmd: string, { folder }: { folder: string }) =>
      folder === "/repo-a" ? new Promise((resolve) => (settleOld = resolve)) : Promise.resolve([{ index: 0, message: "On main: from b" }]),
    );
    const { rerender } = render(<GitStashList folder="/repo-a" />);
    rerender(<GitStashList folder="/repo-b" />);
    await waitFor(() => expect(screen.getByText("On main: from b")).toBeInTheDocument());

    await act(async () => settleOld(STASHES));

    expect(screen.getByText("On main: from b")).toBeInTheDocument();
    expect(screen.queryByText("On main: wip work")).not.toBeInTheDocument();
  });

  it("creates a stash via create_git_stash, then refreshes the list", async () => {
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.type(screen.getByLabelText("Message (optional)"), "wip work");
    await userEvent.click(screen.getByRole("button", { name: "Stash changes" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("create_git_stash", {
        folder: "/repo",
        message: "wip work",
      }),
    );
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());
  });

  it("creates a stash without a message when the field is left blank", async () => {
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Stash changes" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("create_git_stash", {
        folder: "/repo",
        message: undefined,
      }),
    );
  });

  it("calls onChanged after a successful create", async () => {
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    const onChanged = vi.fn();
    render(<GitStashList folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Stash changes" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("routes create through the remote command when remoteHost is set", async () => {
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    render(<GitStashList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Stash changes" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("create_remote_git_stash", {
        folder: "/repo",
        message: undefined,
        host: "dev.example.com",
      }),
    );
  });

  it("surfaces a failed create as a toast error", async () => {
    mockInvoke
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce({ code: "git_error", message: "nothing to stash" });
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Nothing here yet.")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Stash changes" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("nothing to stash"));
  });

  it("applies a stash via apply_git_stash without requiring confirmation", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]);

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("apply_git_stash", {
        folder: "/repo",
        index: 0,
      }),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("calls onChanged after a successful apply", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    const onChanged = vi.fn();
    render(<GitStashList folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]);

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("routes apply through the remote command when remoteHost is set", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce(STASHES);
    render(<GitStashList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]);

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("apply_remote_git_stash", {
        folder: "/repo",
        index: 0,
        host: "dev.example.com",
      }),
    );
  });

  it("disables every row while an apply is in flight, so a second click can't act on a stale index", async () => {
    let resolveApply: () => void = () => {};
    mockInvoke
      .mockResolvedValueOnce(STASHES)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveApply = () => resolve(undefined))))
      .mockResolvedValueOnce(STASHES);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    const applyButtons = screen.getAllByRole("button", { name: "Apply" });
    await userEvent.click(applyButtons[0]);
    expect(applyButtons[0]).toBeDisabled();
    expect(applyButtons[1]).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "Drop" })[1]).toBeDisabled();

    await userEvent.click(applyButtons[1]);
    expect(mockInvoke).toHaveBeenCalledTimes(2);

    resolveApply();
    await waitFor(() => expect(applyButtons[1]).not.toBeDisabled());
  });

  it("surfaces a failed apply as a toast error", async () => {
    mockInvoke
      .mockResolvedValueOnce(STASHES)
      .mockRejectedValueOnce({ code: "git_error", message: "conflict applying stash" });
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]);

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("conflict applying stash"));
  });

  it("asks for confirmation before dropping, and does nothing on cancel", async () => {
    mockInvoke.mockResolvedValue(STASHES);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Drop" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    within(dialog).getByText("Drop stash?");

    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(mockInvoke).not.toHaveBeenCalledWith("drop_git_stash", expect.anything());
  });

  it("drops a stash via drop_git_stash after confirmation, then refreshes", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce([STASHES[1]]);
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Drop" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Drop" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("drop_git_stash", {
        folder: "/repo",
        index: 0,
      }),
    );
  });

  it("calls onChanged after a successful drop", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce([STASHES[1]]);
    const onChanged = vi.fn();
    render(<GitStashList folder="/repo" onChanged={onChanged} />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Drop" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Drop" }));

    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("routes drop through the remote command when remoteHost is set", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockResolvedValueOnce([STASHES[1]]);
    render(<GitStashList folder="/repo" remoteHost="dev.example.com" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Drop" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Drop" }));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith("drop_remote_git_stash", {
        folder: "/repo",
        index: 0,
        host: "dev.example.com",
      }),
    );
  });

  it("surfaces a failed drop as a toast error rather than proceeding silently", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockRejectedValueOnce({
      code: "git_error",
      message: "unable to drop stash",
    });
    render(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Drop" })[0]);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Drop" }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("unable to drop stash"));
  });

  it("shows an error with a retry, not the empty placeholder, when the list can't be read", async () => {
    mockInvoke.mockRejectedValueOnce(new Error("host gone")).mockResolvedValue(STASHES);
    renderWithTooltip(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("Couldn't load — host gone")).toBeInTheDocument());
    expect(screen.queryByText("Nothing here yet.")).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());
  });

  it("replaces the list with the error when the refresh after an apply fails", async () => {
    mockInvoke.mockResolvedValueOnce(STASHES).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("host gone"));
    renderWithTooltip(<GitStashList folder="/repo" />);
    await waitFor(() => expect(screen.getByText("On main: wip work")).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole("button", { name: "Apply" })[0]);

    await waitFor(() => expect(screen.getByText("Couldn't load — host gone")).toBeInTheDocument());
    expect(screen.queryByText("On main: wip work")).not.toBeInTheDocument();
  });
});
