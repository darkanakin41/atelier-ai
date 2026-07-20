import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FirstRunHint } from "./FirstRunHint";

describe("FirstRunHint", () => {
  it("renders the hint when show is true", () => {
    render(<FirstRunHint show onOpenSettings={vi.fn()} />);
    expect(screen.getByText(/This machine/)).toBeInTheDocument();
  });

  it("renders nothing when show is false", () => {
    const { container } = render(<FirstRunHint show={false} onOpenSettings={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("calls onOpenSettings when the settings button is clicked", async () => {
    const onOpenSettings = vi.fn();
    render(<FirstRunHint show onOpenSettings={onOpenSettings} />);
    await userEvent.click(screen.getByRole("button", { name: "Configure it in Settings" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
