import { describe, it, expect } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithTooltip as render } from "@/test/renderWithProviders";
import { AsyncStatusIndicator } from "./AsyncStatusIndicator";

describe("AsyncStatusIndicator", () => {
  it("shows a loading spinner and label when status is loading", () => {
    render(<AsyncStatusIndicator status="loading" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("shows an error message with the parsed error in a focusable tooltip", async () => {
    render(<AsyncStatusIndicator status="error" error={new Error("boom")} />);
    const errorEl = screen.getByText("Error.");
    expect(errorEl).toBeInTheDocument();

    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("boom");
  });

  it("shows an error message with an empty tooltip when no error is given", async () => {
    render(<AsyncStatusIndicator status="error" />);
    const errorEl = screen.getByText("Error.");

    errorEl.focus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("");
  });

  it("applies the given className to the loading wrapper", () => {
    render(<AsyncStatusIndicator status="loading" className="border-t" />);
    expect(screen.getByText("Loading…").closest("div")).toHaveClass("border-t");
  });
});
