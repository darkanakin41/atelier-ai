import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ButtonWithReason } from "./ButtonWithReason";

describe("ButtonWithReason", () => {
  it("shows the reason and links it to the button while disabled", () => {
    render(<ButtonWithReason disabled disabledReason="Pick a folder">Launch</ButtonWithReason>);
    const button = screen.getByRole("button", { name: "Launch" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("Pick a folder");
  });

  it("hides the reason while enabled", () => {
    render(<ButtonWithReason disabledReason="Pick a folder">Launch</ButtonWithReason>);
    expect(screen.queryByText("Pick a folder")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Launch" })).not.toHaveAttribute("aria-describedby");
  });

  it("shows no hint when disabled without a reason", () => {
    render(<ButtonWithReason disabled>Launch</ButtonWithReason>);
    expect(screen.getByRole("button", { name: "Launch" })).not.toHaveAttribute("aria-describedby");
  });

  it("forwards clicks when enabled", async () => {
    const onClick = vi.fn();
    render(<ButtonWithReason onClick={onClick}>Launch</ButtonWithReason>);
    await userEvent.click(screen.getByRole("button", { name: "Launch" }));
    expect(onClick).toHaveBeenCalled();
  });
});
