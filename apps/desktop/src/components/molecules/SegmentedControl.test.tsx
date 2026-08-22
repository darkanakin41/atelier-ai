import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { SegmentedControl } from "./SegmentedControl";

describe("SegmentedControl", () => {
  it("renders every option as a button", () => {
    render(<SegmentedControl value="a" options={["a", "b", "c"]} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "a" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "b" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "c" })).toBeInTheDocument();
  });

  it("applies the active style to the current value only", () => {
    render(<SegmentedControl value="b" options={["a", "b"]} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "b" })).toHaveClass("bg-muted");
    expect(screen.getByRole("button", { name: "a" })).not.toHaveClass("bg-muted");
  });

  it("marks only the active option as aria-pressed within an accessible group", () => {
    render(<SegmentedControl value="b" options={["a", "b"]} onChange={vi.fn()} />);
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "b" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "a" })).toHaveAttribute("aria-pressed", "false");
  });

  it("calls onChange with the clicked option", () => {
    const onChange = vi.fn();
    render(<SegmentedControl value="a" options={["a", "b"]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("renders custom labels instead of the raw option value", () => {
    render(
      <SegmentedControl
        value="all"
        options={["all", "staged"]}
        onChange={vi.fn()}
        labels={{ all: "All", staged: "Staged" }}
      />,
    );
    expect(screen.getByRole("button", { name: "All" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Staged" })).toBeInTheDocument();
  });
});
