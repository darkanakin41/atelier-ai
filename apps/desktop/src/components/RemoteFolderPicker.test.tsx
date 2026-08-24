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
