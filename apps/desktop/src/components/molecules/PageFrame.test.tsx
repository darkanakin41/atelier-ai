import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { PageFrame } from "./PageFrame";

describe("PageFrame", () => {
  it("offers Back only to pages that pass onBack", () => {
    const onBack = vi.fn();
    const { rerender } = render(<PageFrame>content</PageFrame>);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    rerender(<PageFrame onBack={onBack}>content</PageFrame>);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("scrolls the page, or leaves scrolling to its panes when it fills the window", () => {
    const { container, rerender } = render(<PageFrame>content</PageFrame>);
    expect(container.firstChild).toHaveClass("overflow-y-auto");
    rerender(<PageFrame fill>content</PageFrame>);
    expect(container.firstChild).toHaveClass("overflow-hidden");
  });

  it("passes root props through", () => {
    render(<PageFrame data-testid="page" className="@container">content</PageFrame>);
    expect(screen.getByTestId("page")).toHaveClass("@container");
  });
});
