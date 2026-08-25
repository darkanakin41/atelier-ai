import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatCard } from "./StatCard";

describe("StatCard", () => {
  it("renders the label and value", () => {
    render(<StatCard label="Spend today" value="$12.40" />);
    expect(screen.getByText("Spend today")).toBeInTheDocument();
    expect(screen.getByText("$12.40")).toBeInTheDocument();
  });

  it("applies the given value color", () => {
    render(<StatCard label="X" value="87%" valueColor="var(--primary)" />);
    expect(screen.getByText("87%")).toHaveStyle({ color: "var(--primary)" });
  });

  it("renders the footer slot when given", () => {
    render(<StatCard label="X" value="3" footer={<span>2 working · 1 blocked</span>} />);
    expect(screen.getByText("2 working · 1 blocked")).toBeInTheDocument();
  });

  it("renders no footer when omitted", () => {
    const { container } = render(<StatCard label="X" value="3" />);
    expect(container.querySelectorAll("span")).toHaveLength(2);
  });
});
