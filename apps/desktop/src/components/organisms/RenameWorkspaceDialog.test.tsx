import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Workspace } from "@/store/workspaces";

const { mockRename } = vi.hoisted(() => ({ mockRename: vi.fn(() => Promise.resolve()) }));

vi.mock("@/store/workspaces", () => ({
  useWorkspaces: (sel: (s: { rename: typeof mockRename }) => unknown) => sel({ rename: mockRename }),
}));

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
});
