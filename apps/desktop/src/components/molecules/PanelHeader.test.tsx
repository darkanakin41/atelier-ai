import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PanelHeader } from "./PanelHeader";

describe("PanelHeader", () => {
  it("renders the title", () => {
    render(<PanelHeader title="Review" />);
    expect(screen.getByText("Review")).toBeInTheDocument();
  });

  it("renders optional actions beside the title", () => {
    render(
      <PanelHeader title="Review">
        <button type="button">Refresh</button>
      </PanelHeader>,
    );
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("omits the action container when there are no actions", () => {
    const { container } = render(<PanelHeader title="Review" />);
    expect(container.querySelectorAll("div")).toHaveLength(1);
  });

  it("exposes an optional title id for aria-labelledby wiring", () => {
    render(<PanelHeader title="Review" titleId="review-panel-title" />);
    expect(screen.getByText("Review")).toHaveAttribute("id", "review-panel-title");
  });
});
