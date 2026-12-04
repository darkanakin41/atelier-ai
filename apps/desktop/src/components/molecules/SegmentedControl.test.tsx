import { screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { renderWithTooltip } from "@/test/renderWithProviders";
import { SegmentedControl } from "./SegmentedControl";

describe("SegmentedControl", () => {
  it("renders every option as a button", () => {
    renderWithTooltip(<SegmentedControl value="a" options={["a", "b", "c"]} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "a" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "b" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "c" })).toBeInTheDocument();
  });

  it("applies the active style to the current value only", () => {
    renderWithTooltip(<SegmentedControl value="b" options={["a", "b"]} onChange={vi.fn()} />);
    expect(screen.getByRole("button", { name: "b" })).toHaveClass("bg-muted");
    expect(screen.getByRole("button", { name: "a" })).not.toHaveClass("bg-muted");
  });

  it("marks only the active option as aria-pressed within an accessible group", () => {
    renderWithTooltip(<SegmentedControl value="b" options={["a", "b"]} onChange={vi.fn()} />);
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "b" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "a" })).toHaveAttribute("aria-pressed", "false");
  });

  it("calls onChange with the clicked option", () => {
    const onChange = vi.fn();
    renderWithTooltip(<SegmentedControl value="a" options={["a", "b"]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(onChange).toHaveBeenCalledWith("b");
  });

  it("renders custom labels instead of the raw option value", () => {
    renderWithTooltip(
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

  it("marks a disabled option as aria-disabled and blocks its onChange", () => {
    const onChange = vi.fn();
    renderWithTooltip(<SegmentedControl value="a" options={["a", "b"]} onChange={onChange} disabledOptions={["b"]} />);
    const disabledButton = screen.getByRole("button", { name: "b" });
    expect(disabledButton).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(disabledButton);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("grows every option's pointer target to the WCAG 2.5.8 24px minimum without enlarging the text", () => {
    renderWithTooltip(<SegmentedControl value="a" options={["a", "b"]} onChange={vi.fn()} />);
    const button = screen.getByRole("button", { name: "a" });
    expect(button).toHaveClass("relative", "min-h-6", "text-xs");
    expect(button).toHaveClass("after:absolute", "after:content-['']", "after:-inset-x-0.5", "after:-inset-y-1");
  });

  it("does not mark an option disabled when disabledOptions omits it", () => {
    renderWithTooltip(<SegmentedControl value="a" options={["a", "b"]} onChange={vi.fn()} disabledOptions={["b"]} />);
    expect(screen.getByRole("button", { name: "a" })).toHaveAttribute("aria-disabled", "false");
  });

  it("does not render a tooltip for a disabled option when no disabledReason is given", async () => {
    renderWithTooltip(<SegmentedControl value="a" options={["a", "b"]} onChange={vi.fn()} disabledOptions={["b"]} />);
    const disabledButton = screen.getByRole("button", { name: "b" });
    disabledButton.focus();
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("shows disabledReason as a tooltip on the disabled option", async () => {
    renderWithTooltip(
      <SegmentedControl value="a" options={["a", "b"]} onChange={vi.fn()} disabledOptions={["b"]} disabledReason="not available" />,
    );
    const disabledButton = screen.getByRole("button", { name: "b" });
    disabledButton.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("not available");
  });
});
