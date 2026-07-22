import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { SecondaryFoldersField } from "./SecondaryFoldersField";

describe("SecondaryFoldersField", () => {
  it("renders no folder rows when the list is empty", () => {
    render(<SecondaryFoldersField folders={[]} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByRole("button", { name: /add folder/i })).toBeInTheDocument();
    expect(screen.queryByTitle(/remove/i)).not.toBeInTheDocument();
  });

  it("renders a row per folder", () => {
    render(
      <SecondaryFoldersField folders={["/repo/backend", "/repo/shared"]} onAdd={vi.fn()} onRemove={vi.fn()} />,
    );
    expect(screen.getByText("/repo/backend")).toBeInTheDocument();
    expect(screen.getByText("/repo/shared")).toBeInTheDocument();
  });

  it("calls onAdd when the add-folder button is clicked", () => {
    const onAdd = vi.fn();
    render(<SecondaryFoldersField folders={[]} onAdd={onAdd} onRemove={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /add folder/i }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("calls onRemove with the folder's index when its remove button is clicked", () => {
    const onRemove = vi.fn();
    render(
      <SecondaryFoldersField
        folders={["/repo/backend", "/repo/shared"]}
        onAdd={vi.fn()}
        onRemove={onRemove}
      />,
    );
    fireEvent.click(screen.getByTitle("Remove /repo/shared"));
    expect(onRemove).toHaveBeenCalledWith(1);
  });
});
