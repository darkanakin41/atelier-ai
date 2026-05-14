import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("renders the message text", () => {
    render(<EmptyState message="No workspaces yet." />);
    expect(screen.getByText("No workspaces yet.")).toBeInTheDocument();
  });

  it("renders as a paragraph element", () => {
    const { container } = render(<EmptyState message="Empty" />);
    expect(container.querySelector("p")).toBeInTheDocument();
  });

  it("applies extra className when provided", () => {
    const { container } = render(<EmptyState message="Empty" className="mt-4" />);
    expect(container.querySelector("p")?.className).toContain("mt-4");
  });
});
