import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ToggleRow } from "./ToggleRow";

describe("ToggleRow", () => {
  it("renders the label and reflects the checked state", () => {
    render(<ToggleRow id="row" label="Some setting" checked onChange={vi.fn()} />);
    expect(screen.getByLabelText("Some setting")).toBeChecked();
  });

  it("renders a sans sentence-case label, not the uppercase mono Eyebrow voice", () => {
    render(<ToggleRow id="row" label="Some setting" checked onChange={vi.fn()} />);
    const label = screen.getByText("Some setting");
    expect(label).toHaveClass("font-sans", "text-sm", "font-medium");
    expect(label).not.toHaveClass("font-mono", "uppercase");
  });

  it("calls onChange with the new value when toggled", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ToggleRow id="row" label="Some setting" checked={false} onChange={onChange} />);
    await user.click(screen.getByLabelText("Some setting"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("disables the switch and dims the label when disabled", () => {
    render(<ToggleRow id="row" label="Some setting" checked={false} disabled onChange={vi.fn()} />);
    expect(screen.getByLabelText("Some setting")).toBeDisabled();
    expect(screen.getByText("Some setting")).toHaveClass("text-subtle-foreground");
  });

  it("renders helper text when provided, linked to the switch via aria-describedby", () => {
    render(
      <ToggleRow id="row" label="Some setting" checked={false} helper="Explains the setting." onChange={vi.fn()} />,
    );
    expect(screen.getByText("Explains the setting.")).toBeInTheDocument();
    expect(screen.getByLabelText("Some setting")).toHaveAttribute("aria-describedby", "row-helper");
  });

  it("omits helper text when not provided", () => {
    render(<ToggleRow id="row" label="Some setting" checked={false} onChange={vi.fn()} />);
    expect(screen.queryByText("Explains the setting.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Some setting")).not.toHaveAttribute("aria-describedby");
  });
});
