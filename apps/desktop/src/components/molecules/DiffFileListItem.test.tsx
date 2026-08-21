import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { DiffFileListItem } from "./DiffFileListItem";

describe("DiffFileListItem", () => {
  it("renders the path and status badge", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.getByText("src/a.rs")).toBeInTheDocument();
    expect(screen.getByText("M")).toBeInTheDocument();
  });

  it("calls onSelect when clicked", () => {
    const onSelect = vi.fn();
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("applies selected styling when selected is true", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={true} onSelect={() => {}} />);
    expect(screen.getByRole("button").className.split(" ")).toContain("bg-surface-2");
  });

  it("does not apply selected styling when selected is false", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.getByRole("button").className.split(" ")).not.toContain("bg-surface-2");
  });
});
