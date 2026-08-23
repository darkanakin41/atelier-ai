import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AddFolderButton } from "./AddFolderButton";

describe("AddFolderButton", () => {
  it("renders the given label", () => {
    render(<AddFolderButton label="Add local folder…" onClick={vi.fn()} />);
    expect(screen.getByText("Add local folder…")).toBeInTheDocument();
  });

  it("calls onClick when clicked", () => {
    const onClick = vi.fn();
    render(<AddFolderButton label="Add folder…" onClick={onClick} />);
    fireEvent.click(screen.getByText("Add folder…"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
