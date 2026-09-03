import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ConflictHunkRow } from "./ConflictHunkRow";

const HUNK = { id: "3", ours: "our content", theirs: "their content" };

describe("ConflictHunkRow", () => {
  it("renders ours and theirs content side by side", () => {
    render(<ConflictHunkRow hunk={HUNK} onPick={vi.fn()} />);
    expect(screen.getByText("our content")).toBeInTheDocument();
    expect(screen.getByText("their content")).toBeInTheDocument();
  });

  it("calls onPick with 'ours' when Use ours is clicked", async () => {
    const onPick = vi.fn();
    render(<ConflictHunkRow hunk={HUNK} onPick={onPick} />);
    await userEvent.click(screen.getByRole("button", { name: "Use ours" }));
    expect(onPick).toHaveBeenCalledWith("ours");
  });

  it("calls onPick with 'theirs' when Use theirs is clicked", async () => {
    const onPick = vi.fn();
    render(<ConflictHunkRow hunk={HUNK} onPick={onPick} />);
    await userEvent.click(screen.getByRole("button", { name: "Use theirs" }));
    expect(onPick).toHaveBeenCalledWith("theirs");
  });

  it("disables both pick buttons when disabled is set", () => {
    render(<ConflictHunkRow hunk={HUNK} onPick={vi.fn()} disabled />);
    expect(screen.getByRole("button", { name: "Use ours" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Use theirs" })).toBeDisabled();
  });
});
