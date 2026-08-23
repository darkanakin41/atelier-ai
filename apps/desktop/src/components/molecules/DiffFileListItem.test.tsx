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

  it("shows the added and removed counts when both are given", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} added={3} removed={1} />);
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText("-1")).toBeInTheDocument();
  });

  it("shows only the added count when there are no removals", () => {
    render(<DiffFileListItem path="src/a.rs" status="A" selected={false} onSelect={() => {}} added={5} removed={0} />);
    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.queryByText(/^-/)).not.toBeInTheDocument();
  });

  it("renders no counts when added and removed are both zero", () => {
    render(<DiffFileListItem path="src/renamed.rs" status="R" selected={false} onSelect={() => {}} added={0} removed={0} />);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^-/)).not.toBeInTheDocument();
  });

  it("renders no counts when added/removed are not provided", () => {
    render(<DiffFileListItem path="src/a.rs" status="M" selected={false} onSelect={() => {}} />);
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });
});
