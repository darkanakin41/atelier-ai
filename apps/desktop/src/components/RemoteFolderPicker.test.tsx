import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const mockRemoteBrowsePathsState = vi.hoisted(() => ({
  paths: {} as Record<string, string[]>,
  record: vi.fn(),
}));
vi.mock("@/store/remoteBrowsePaths", () => ({
  useRemoteBrowsePaths: (sel: (s: typeof mockRemoteBrowsePathsState) => unknown) =>
    sel(mockRemoteBrowsePathsState),
}));

import { RemoteFolderPicker } from "./RemoteFolderPicker";

beforeEach(() => {
  invoke.mockReset();
  mockRemoteBrowsePathsState.paths = {};
  mockRemoteBrowsePathsState.record.mockReset();
});

describe("RemoteFolderPicker", () => {
  it("lists the directories returned by remote_ls", async () => {
    invoke.mockResolvedValue(["projects", "scratch"]);
    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);

    expect(await screen.findByText("projects")).toBeInTheDocument();
    expect(screen.getByText("scratch")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "prod", path: "~" });
  });

  it("keeps the previous listing visible (dimmed) while a navigation is loading", async () => {
    let resolveSecond: (dirs: string[]) => void = () => {};
    invoke
      .mockResolvedValueOnce(["projects"])
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);
    const projects = await screen.findByText("projects");

    await userEvent.click(projects);

    // Previous entry stays in the DOM (dimmed via the disabled list wrapper),
    // not blanked out while the second request is in flight. Scoped to the
    // directory list since the breadcrumb now also renders a "projects" segment.
    expect(within(screen.getByRole("group", { name: "Remote directories" })).getByText("projects")).toBeInTheDocument();
    expect(screen.getByText(/listing/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    resolveSecond([]);
    await waitFor(() => expect(screen.queryByText(/listing/)).not.toBeInTheDocument());
  });

  it("shows a Retry button on error and re-issues the request", async () => {
    invoke.mockRejectedValueOnce(new Error("connection refused"));
    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);

    expect(await screen.findByText("Can't reach prod.")).toBeInTheDocument();
    const retryButton = screen.getByRole("button", { name: "Retry" });

    invoke.mockResolvedValueOnce(["projects"]);
    await userEvent.click(retryButton);

    expect(await screen.findByText("projects")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("keeps the raw stderr behind a Details disclosure", async () => {
    invoke.mockRejectedValueOnce(new Error("connection refused"));
    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);

    expect(await screen.findByText("Can't reach prod.")).toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(screen.getByText("Error: connection refused")).toBeInTheDocument();
  });

  it("shows an Edit host… button that calls onEditHost when provided", async () => {
    invoke.mockRejectedValueOnce(new Error("connection refused"));
    const onEditHost = vi.fn();
    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} onEditHost={onEditHost} />);

    const editButton = await screen.findByRole("button", { name: "Edit host…" });
    await userEvent.click(editButton);
    expect(onEditHost).toHaveBeenCalled();
  });

  it("does not show an Edit host… button when onEditHost is not provided", async () => {
    invoke.mockRejectedValueOnce(new Error("connection refused"));
    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);

    await screen.findByText("Can't reach prod.");
    expect(screen.queryByRole("button", { name: "Edit host…" })).not.toBeInTheDocument();
  });

  it("resets the keyboard selection back to the first entry after a retry", async () => {
    const user = userEvent.setup();
    invoke.mockResolvedValueOnce(["alpha", "beta"]).mockRejectedValueOnce(new Error("boom"));
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    const group = await screen.findByRole("group", { name: "Remote directories" });
    group.focus();
    await screen.findByRole("button", { name: "alpha" });

    await user.click(screen.getByRole("button", { name: "alpha" }));
    await screen.findByRole("button", { name: "Retry" });

    // Bump the selection past index 0 on the cached (dimmed) listing shown
    // behind the error banner.
    await user.keyboard("{ArrowDown}");

    invoke.mockResolvedValueOnce(["only-one"]);
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "only-one" })).toHaveAttribute("aria-current", "true"));
  });

  it("cancel reverts to the last known-good listing without re-invoking remote_ls", async () => {
    let resolveSecond: (dirs: string[]) => void = () => {};
    invoke
      .mockResolvedValueOnce(["projects"])
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);
    const projects = await screen.findByText("projects");
    await userEvent.click(projects);

    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();
    invoke.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByText(/listing/)).not.toBeInTheDocument());
    expect(screen.getByText("projects")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();

    // Let the in-flight (now-ignored) promise settle so it doesn't leak into
    // another test.
    resolveSecond([]);
  });

  it("cancelling the very first load (before anything has succeeded) re-issues the request instead of getting stuck", async () => {
    let resolveFirst: (dirs: string[]) => void = () => {};
    invoke.mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)));

    render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();

    invoke.mockResolvedValueOnce(["projects"]);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("projects")).toBeInTheDocument();

    // Let the aborted first promise settle so it doesn't leak into another test.
    resolveFirst([]);
  });

  it("switching host issues a single request for the new host's path, not a stale one for the old browsePath", async () => {
    invoke.mockResolvedValueOnce(["projects"]);
    const { rerender } = render(<RemoteFolderPicker host="prod" onSelect={vi.fn()} />);
    const projectsEntry = await screen.findByText("projects");

    let resolveNav: (dirs: string[]) => void = () => {};
    invoke.mockImplementationOnce(() => new Promise((resolve) => (resolveNav = resolve)));
    await userEvent.click(projectsEntry);
    await screen.findByRole("button", { name: "Cancel" });

    invoke.mockClear();
    invoke.mockResolvedValueOnce(["lab-dir"]);
    rerender(<RemoteFolderPicker host="lab" onSelect={vi.fn()} />);

    expect(await screen.findByText("lab-dir")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "lab", path: "~" });

    // Let the stale prod navigation settle so it doesn't leak into another test.
    resolveNav([]);
  });

  it("does not call onSelect after listing the initial directory", async () => {
    invoke.mockResolvedValue(["projects", "code"]);
    const onSelect = vi.fn();
    render(<RemoteFolderPicker host="box" onSelect={onSelect} />);

    await waitFor(() => expect(screen.getByText("projects")).toBeInTheDocument());

    expect(onSelect).not.toHaveBeenCalled();
  });

  it("keeps Use this folder available but does not auto-select while browsing", async () => {
    invoke.mockResolvedValue(["projects"]);
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<RemoteFolderPicker host="box" onSelect={onSelect} />);

    await waitFor(() => expect(screen.getByText("projects")).toBeInTheDocument());
    await user.click(screen.getByText("projects"));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~/projects" }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("calls onSelect with the browsed path only when Use this folder is clicked", async () => {
    invoke.mockResolvedValue(["projects"]);
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<RemoteFolderPicker host="box" onSelect={onSelect} />);

    await waitFor(() => expect(screen.getByText("projects")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Use this folder" }));

    expect(onSelect).toHaveBeenCalledWith("~");
  });

  it("disables Use this folder while the listing is loading or errored", async () => {
    invoke.mockRejectedValueOnce(new Error("boom"));
    render(<RemoteFolderPicker host="box" onSelect={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Use this folder" })).toBeDisabled();
    await waitFor(() => expect(screen.getByText("Can't reach box.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Use this folder" })).toBeDisabled();
  });

  it("shows a breadcrumb built from the current path", async () => {
    invoke.mockResolvedValue(["api"]);
    render(<RemoteFolderPicker host="box" initialPath="~/work" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Remote directories" })).toBeInTheDocument());
    expect(screen.getByText("~")).toBeInTheDocument();
    expect(screen.getByText("work")).toBeInTheDocument();
  });

  it("navigates via a breadcrumb segment", async () => {
    const user = userEvent.setup();
    invoke.mockResolvedValue(["api"]);
    render(<RemoteFolderPicker host="box" initialPath="~/work/nested" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "work" })).toBeInTheDocument());
    invoke.mockClear();
    await user.click(screen.getByRole("button", { name: "work" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~/work" }));
  });

  it("does not show a '..' entry at the home directory", async () => {
    invoke.mockResolvedValue([]);
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByText("No subfolders")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: ".." })).not.toBeInTheDocument();
  });

  it("shows a permission-denied headline for a folder the user can't list", async () => {
    invoke.mockRejectedValueOnce("Can't read this folder — permission denied on box.");
    render(<RemoteFolderPicker host="box" initialPath="/root" onSelect={vi.fn()} onEditHost={vi.fn()} />);
    expect(await screen.findByText("Permission denied — you can't list this folder as this user.")).toBeInTheDocument();
    expect(screen.queryByText("No subfolders")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit host…" })).not.toBeInTheDocument();
  });

  it("shows a not-found headline naming the path when it doesn't exist", async () => {
    invoke.mockRejectedValueOnce("find: '/gone': No such file or directory");
    render(<RemoteFolderPicker host="box" initialPath="/gone" onSelect={vi.fn()} onEditHost={vi.fn()} />);
    expect(await screen.findByText("/gone doesn't exist on box.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit host…" })).not.toBeInTheDocument();
  });

  it("treats an ssh auth failure as an unreachable host, not a folder permission error", async () => {
    invoke.mockRejectedValueOnce("box: Permission denied (publickey).");
    render(<RemoteFolderPicker host="box" onSelect={vi.fn()} />);
    expect(await screen.findByText("Can't reach box.")).toBeInTheDocument();
  });

  it("shows a '..' entry once below the home directory and ascends via it", async () => {
    const user = userEvent.setup();
    invoke.mockResolvedValue(["api"]);
    render(<RemoteFolderPicker host="box" initialPath="~/work" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: ".." })).toBeInTheDocument());
    invoke.mockClear();
    await user.click(screen.getByRole("button", { name: ".." }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~" }));
  });

  it("hides the raw path input by default and reveals it via the toggle", async () => {
    const user = userEvent.setup();
    invoke.mockResolvedValue([]);
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Remote directories" })).toBeInTheDocument());
    expect(screen.queryByLabelText("Remote folder path")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Type a path" }));
    expect(screen.getByLabelText("Remote folder path")).toBeInTheDocument();
  });

  it("commits a typed path on Enter", async () => {
    const user = userEvent.setup();
    invoke.mockResolvedValueOnce([]).mockResolvedValueOnce(["etc"]);
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Remote directories" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Type a path" }));
    const input = screen.getByLabelText("Remote folder path");
    await user.clear(input);
    await user.type(input, "/srv{Enter}");
    await waitFor(() => expect(invoke).toHaveBeenLastCalledWith("remote_ls", { host: "box", path: "/srv" }));
  });

  it("ignores committing a blank or whitespace-only typed path", async () => {
    const user = userEvent.setup();
    invoke.mockResolvedValue([]);
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("group", { name: "Remote directories" })).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Type a path" }));
    const input = screen.getByLabelText("Remote folder path");
    await user.clear(input);
    invoke.mockClear();
    await user.type(input, "   {Enter}");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("shows recent chips for the host and navigates on click", async () => {
    const user = userEvent.setup();
    mockRemoteBrowsePathsState.paths = { box: ["~/projects", "/srv/app"] };
    invoke.mockResolvedValue([]);
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "/srv/app" })).toBeInTheDocument());
    invoke.mockClear();
    await user.click(screen.getByRole("button", { name: "/srv/app" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "/srv/app" }));
  });

  it("records the browsed path once a listing succeeds", async () => {
    invoke.mockResolvedValue(["projects"]);
    render(<RemoteFolderPicker host="box" initialPath="~" onSelect={vi.fn()} />);
    await waitFor(() => expect(mockRemoteBrowsePathsState.record).toHaveBeenCalledWith("box", "~"));
  });

  describe("keyboard navigation", () => {
    async function renderWithTwoDirs(onSelect = vi.fn()) {
      const user = userEvent.setup();
      invoke.mockResolvedValue(["alpha", "beta"]);
      render(<RemoteFolderPicker host="box" initialPath="~" onSelect={onSelect} />);
      const listbox = await screen.findByRole("group", { name: "Remote directories" });
      listbox.focus();
      await waitFor(() => expect(screen.getByRole("button", { name: "alpha" })).toBeInTheDocument());
      return { user, listbox, onSelect };
    }

    it("moves the selection down and up with arrow keys", async () => {
      const { user } = await renderWithTwoDirs();
      expect(screen.getByRole("button", { name: "alpha" })).toHaveAttribute("aria-current", "true");
      expect(screen.getByRole("button", { name: "beta" })).not.toHaveAttribute("aria-current");
      await user.keyboard("{ArrowDown}");
      expect(screen.getByRole("button", { name: "beta" })).toHaveAttribute("aria-current", "true");
      expect(screen.getByRole("button", { name: "alpha" })).not.toHaveAttribute("aria-current");
      await user.keyboard("{ArrowUp}");
      expect(screen.getByRole("button", { name: "alpha" })).toHaveAttribute("aria-current", "true");
    });

    it("descends into the selected directory on ArrowRight", async () => {
      const { user } = await renderWithTwoDirs();
      invoke.mockClear();
      invoke.mockResolvedValueOnce(["nested"]);
      await user.keyboard("{ArrowRight}");
      await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~/alpha" }));
    });

    it("descends into the selected directory on Enter", async () => {
      const { user } = await renderWithTwoDirs();
      invoke.mockClear();
      invoke.mockResolvedValueOnce(["nested"]);
      await user.keyboard("{Enter}");
      await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~/alpha" }));
    });

    it("ascends on Backspace when possible", async () => {
      const user = userEvent.setup();
      invoke.mockResolvedValueOnce(["alpha"]).mockResolvedValueOnce(["projects"]);
      render(<RemoteFolderPicker host="box" initialPath="~/alpha" onSelect={vi.fn()} />);
      const listbox = await screen.findByRole("group", { name: "Remote directories" });
      listbox.focus();
      await waitFor(() => expect(screen.queryByText(/listing/)).not.toBeInTheDocument());
      invoke.mockClear();
      await user.keyboard("{Backspace}");
      await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~" }));
    });

    it("does not ascend past the home directory", async () => {
      const { user } = await renderWithTwoDirs();
      invoke.mockClear();
      await user.keyboard("{Backspace}");
      expect(invoke).not.toHaveBeenCalled();
    });

    it("selects the browsed folder on Ctrl+Enter, same as Use this folder", async () => {
      const onSelect = vi.fn();
      const { user } = await renderWithTwoDirs(onSelect);
      await user.keyboard("{ArrowDown}");
      await user.keyboard("{Control>}{Enter}{/Control}");
      expect(onSelect).toHaveBeenCalledWith("~");
    });

    it("does not select on Ctrl+Enter while the listing is errored", async () => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      invoke.mockRejectedValueOnce(new Error("boom"));
      render(<RemoteFolderPicker host="box" initialPath="~" onSelect={onSelect} />);
      const group = await screen.findByRole("group", { name: "Remote directories" });
      await screen.findByRole("button", { name: "Retry" });
      group.focus();

      await user.keyboard("{Control>}{Enter}{/Control}");
      expect(onSelect).not.toHaveBeenCalled();
    });
  });
});
