import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { openDialog, mockToastError } = vi.hoisted(() => ({ openDialog: vi.fn(), mockToastError: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));
vi.mock("@/components/RemoteFolderPicker", () => ({
  RemoteFolderPicker: ({ host, initialPath, onSelect }: { host: string; initialPath?: string; onSelect: (path: string) => void }) => (
    <button type="button" data-initial-path={initialPath} onClick={() => onSelect(`~/on-${host}`)}>
      remote picker
    </button>
  ),
}));

import { WorkspaceFolderField } from "./WorkspaceFolderField";

function renderField(props: Partial<React.ComponentProps<typeof WorkspaceFolderField>> = {}) {
  const onChange = vi.fn();
  render(
    <>
      <span id="label">Folder</span>
      <WorkspaceFolderField folder="" onChange={onChange} aria-labelledby="label" {...props} />
    </>,
  );
  return onChange;
}

beforeEach(() => {
  openDialog.mockReset();
  mockToastError.mockReset();
});

describe("WorkspaceFolderField", () => {
  it("is a group labelled by the given heading", () => {
    renderField();
    expect(screen.getByRole("group", { name: "Folder" })).toBeInTheDocument();
  });

  it("picks a local folder with the native dialog", async () => {
    openDialog.mockResolvedValue("C:/code/app");
    const onChange = renderField();
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("C:/code/app"));
    expect(openDialog).toHaveBeenCalledWith({ directory: true, multiple: false });
  });

  it("opens both pickers at the machine's start path", async () => {
    openDialog.mockResolvedValue(null);
    renderField({ startPath: "/home/me/src" });
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    expect(openDialog).toHaveBeenCalledWith({ directory: true, multiple: false, defaultPath: "/home/me/src" });
  });

  it("starts the remote picker at the host's start path", () => {
    renderField({ host: "prod", startPath: "~/work" });
    expect(screen.getByRole("button", { name: "remote picker" })).toHaveAttribute("data-initial-path", "~/work");
  });

  it("ignores a cancelled native dialog", async () => {
    openDialog.mockResolvedValue(null);
    const onChange = renderField();
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(openDialog).toHaveBeenCalled());
    expect(onChange).not.toHaveBeenCalled();
  });

  it("toasts when the native dialog fails to open", async () => {
    openDialog.mockRejectedValue(new Error("no portal"));
    const onChange = renderField();
    await userEvent.click(screen.getByRole("button", { name: "Choose folder…" }));
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith("Couldn't open folder"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the remote picker inline for a host", async () => {
    const onChange = renderField({ host: "prod" });
    expect(screen.queryByRole("button", { name: "Choose folder…" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "remote picker" }));
    expect(onChange).toHaveBeenCalledWith("~/on-prod");
  });

  it("shows the picked folder; Change reopens the native dialog locally", async () => {
    openDialog.mockResolvedValue("C:/other");
    const onChange = renderField({ folder: "C:/code/app" });
    expect(screen.getByText("C:/code/app")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("C:/other"));
  });

  it("Change clears a remote folder so the picker shows again", async () => {
    const onChange = renderField({ host: "prod", folder: "~/api" });
    expect(screen.queryByRole("button", { name: "remote picker" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(onChange).toHaveBeenCalledWith("");
    expect(openDialog).not.toHaveBeenCalled();
  });
});
