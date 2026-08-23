import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DiffStatCounts } from "./DiffStatCounts";

describe("DiffStatCounts", () => {
  it("shows both added and removed counts when both are positive", () => {
    render(<DiffStatCounts added={3} removed={1} />);
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText("-1")).toBeInTheDocument();
  });

  it("shows only the added count when removed is zero", () => {
    render(<DiffStatCounts added={5} removed={0} />);
    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.queryByText(/^-/)).not.toBeInTheDocument();
  });

  it("shows only the removed count when added is zero", () => {
    render(<DiffStatCounts added={0} removed={4} />);
    expect(screen.getByText("-4")).toBeInTheDocument();
    expect(screen.queryByText(/^\+/)).not.toBeInTheDocument();
  });

  it("renders nothing when both counts are zero", () => {
    const { container } = render(<DiffStatCounts added={0} removed={0} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("forwards data-testid to the wrapping span", () => {
    render(<DiffStatCounts added={2} removed={1} data-testid="stat-total" />);
    expect(screen.getByTestId("stat-total")).toHaveTextContent("+2");
    expect(screen.getByTestId("stat-total")).toHaveTextContent("-1");
  });
});
