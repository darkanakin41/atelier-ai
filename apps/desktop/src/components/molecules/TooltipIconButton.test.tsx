import { describe, it, expect, vi } from "vitest";
import { createRef } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { X } from "lucide-react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { TooltipIconButton } from "./TooltipIconButton";

describe("TooltipIconButton", () => {
  it("renders an IconButton named by its label and forwards clicks", () => {
    const onClick = vi.fn();
    render(<TooltipIconButton icon={X} label="Close" onClick={onClick} />);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("passes pressed and disabled through", () => {
    render(<TooltipIconButton icon={X} label="Toggle" pressed disabled />);
    const button = screen.getByRole("button", { name: "Toggle" });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toBeDisabled();
  });

  it("forwards its ref to the button", () => {
    const ref = createRef<HTMLButtonElement>();
    render(<TooltipIconButton ref={ref} icon={X} label="Close" />);
    expect(ref.current).toBe(screen.getByRole("button", { name: "Close" }));
  });
});
