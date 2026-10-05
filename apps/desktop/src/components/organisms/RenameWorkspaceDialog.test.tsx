import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockRename, mockToastError } = vi.hoisted(() => ({
  mockRename: vi.fn(() => Promise.resolve()),
  mockToastError: vi.fn(),
}));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { rename: typeof mockRename }) => unknown) => sel({ rename: mockRename }),
}));
vi.mock("sonner", () => ({ toast: { error: mockToastError } }));

import { RenameWorkspaceDialog } from "./RenameWorkspaceDialog";

const WORKSPACE = { id: "ws-1", name: "Old Name" } as Workspace;

function renderDialog(onOpenChange = vi.fn()) {
  render(<RenameWorkspaceDialog workspace={WORKSPACE} open onOpenChange={onOpenChange} />);
  return { onOpenChange, input: screen.getByRole("textbox", { name: "Workspace name" }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RenameWorkspaceDialog", () => {
  it("prefills the current name", () => {
    const { input } = renderDialog();
    expect(input).toHaveValue("Old Name");
  });

  it("saves the trimmed name and closes", async () => {
    const { input, onOpenChange } = renderDialog();
    fireEvent.change(input, { target: { value: "  New Name  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mockRename).toHaveBeenCalledWith("ws-1", "New Name");
  });

  it("saves on Enter", async () => {
    const { input } = renderDialog();
    fireEvent.change(input, { target: { value: "New Name" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(mockRename).toHaveBeenCalledWith("ws-1", "New Name"));
  });

  it("closes without renaming when the name is unchanged", async () => {
    const { onOpenChange } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mockRename).not.toHaveBeenCalled();
  });

  it("disables Save and ignores Enter for a blank name", () => {
    const { input, onOpenChange } = renderDialog();
    fireEvent.change(input, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mockRename).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("toasts and stays open when the rename fails", async () => {
    mockRename.mockRejectedValueOnce(new Error("disk full"));
    const { input, onOpenChange } = renderDialog();
    fireEvent.change(input, { target: { value: "New Name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith("Couldn't rename workspace", { description: "Error: disk full" }),
    );
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("resets the draft to the current name when reopened", () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(<RenameWorkspaceDialog workspace={WORKSPACE} open onOpenChange={onOpenChange} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Workspace name" }), { target: { value: "Abandoned" } });
    rerender(<RenameWorkspaceDialog workspace={WORKSPACE} open={false} onOpenChange={onOpenChange} />);
    rerender(<RenameWorkspaceDialog workspace={WORKSPACE} open onOpenChange={onOpenChange} />);
    expect(screen.getByRole("textbox", { name: "Workspace name" })).toHaveValue("Old Name");
  });
});
