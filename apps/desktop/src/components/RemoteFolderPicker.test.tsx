import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { RemoteFolderPicker } from "./RemoteFolderPicker";

beforeEach(() => {
  invoke.mockReset();
});

describe("RemoteFolderPicker", () => {
  it("lists the directories returned by remote_ls", async () => {
    invoke.mockResolvedValue(["projects", "scratch"]);
    render(<RemoteFolderPicker host="prod" value="" onChange={vi.fn()} />);

    expect(await screen.findByText("projects")).toBeInTheDocument();
    expect(screen.getByText("scratch")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "prod", path: "~" });
  });

  it("keeps the previous listing visible (dimmed) while a navigation is loading", async () => {
    let resolveSecond: (dirs: string[]) => void = () => {};
    invoke
      .mockResolvedValueOnce(["projects"])
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    render(<RemoteFolderPicker host="prod" value="" onChange={vi.fn()} />);
    const projects = await screen.findByText("projects");

    await userEvent.click(projects);

    // Previous entry stays in the DOM (dimmed via the disabled list wrapper),
    // not blanked out while the second request is in flight.
    expect(screen.getByText("projects")).toBeInTheDocument();
    expect(screen.getByText(/listing/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();

    resolveSecond([]);
    await waitFor(() => expect(screen.queryByText(/listing/)).not.toBeInTheDocument());
  });

  it("shows a Retry button on error and re-issues the request", async () => {
    invoke.mockRejectedValueOnce(new Error("connection refused"));
    render(<RemoteFolderPicker host="prod" value="" onChange={vi.fn()} />);

    expect(await screen.findByText("Error: connection refused")).toBeInTheDocument();
    const retryButton = screen.getByRole("button", { name: "Retry" });

    invoke.mockResolvedValueOnce(["projects"]);
    await userEvent.click(retryButton);

    expect(await screen.findByText("projects")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("cancel reverts to the last known-good listing without re-invoking remote_ls", async () => {
    let resolveSecond: (dirs: string[]) => void = () => {};
    invoke
      .mockResolvedValueOnce(["projects"])
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));

    render(<RemoteFolderPicker host="prod" value="" onChange={vi.fn()} />);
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

    render(<RemoteFolderPicker host="prod" value="" onChange={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument();

    invoke.mockResolvedValueOnce(["projects"]);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(await screen.findByText("projects")).toBeInTheDocument();

    // Let the aborted first promise settle so it doesn't leak into another test.
    resolveFirst([]);
  });

  it("switching host issues a single request for the new host's path, not a stale one for the old browsePath", async () => {
    invoke.mockResolvedValueOnce(["projects"]);
    const { rerender } = render(<RemoteFolderPicker host="prod" value="" onChange={vi.fn()} />);
    const projectsEntry = await screen.findByText("projects");

    let resolveNav: (dirs: string[]) => void = () => {};
    invoke.mockImplementationOnce(() => new Promise((resolve) => (resolveNav = resolve)));
    await userEvent.click(projectsEntry);
    await screen.findByRole("button", { name: "Cancel" });

    invoke.mockClear();
    invoke.mockResolvedValueOnce(["lab-dir"]);
    rerender(<RemoteFolderPicker host="lab" value="" onChange={vi.fn()} />);

    expect(await screen.findByText("lab-dir")).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "lab", path: "~" });

    // Let the stale prod navigation settle so it doesn't leak into another test.
    resolveNav([]);
  });

  it("does not call onChange after listing the initial directory", async () => {
    invoke.mockResolvedValue(["projects", "code"]);
    const onChange = vi.fn();
    render(<RemoteFolderPicker host="box" value="" onChange={onChange} />);

    await waitFor(() => expect(screen.getByText("projects")).toBeInTheDocument());

    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps Use this folder available but does not auto-select while browsing", async () => {
    invoke.mockResolvedValue(["projects"]);
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RemoteFolderPicker host="box" value="" onChange={onChange} />);

    await waitFor(() => expect(screen.getByText("projects")).toBeInTheDocument());
    await user.click(screen.getByText("projects"));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("remote_ls", { host: "box", path: "~/projects" }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("calls onChange with the browsed path only when Use this folder is clicked", async () => {
    invoke.mockResolvedValue(["projects"]);
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RemoteFolderPicker host="box" value="" onChange={onChange} />);

    await waitFor(() => expect(screen.getByText("projects")).toBeInTheDocument());
    await user.click(screen.getByRole("button", { name: "Use this folder" }));

    expect(onChange).toHaveBeenCalledWith("~");
  });

  it("disables Use this folder while the listing is loading or errored", async () => {
    invoke.mockRejectedValueOnce(new Error("boom"));
    render(<RemoteFolderPicker host="box" value="" onChange={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Use this folder" })).toBeDisabled();
    await waitFor(() => expect(screen.getByText("Error: boom")).toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Use this folder" })).toBeDisabled();
  });
});
