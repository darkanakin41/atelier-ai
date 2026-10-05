import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LoadingState } from "./LoadingState";

describe("LoadingState", () => {
  it("announces a default loading label", () => {
    render(<LoadingState />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading…");
  });

  it("renders a custom label", () => {
    render(<LoadingState label="Loading diff…" />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading diff…");
  });

  it("renders the spinner", () => {
    const { container } = render(<LoadingState />);
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("merges an extra className", () => {
    render(<LoadingState className="justify-center" />);
    expect(screen.getByRole("status")).toHaveClass("justify-center");
  });
});
