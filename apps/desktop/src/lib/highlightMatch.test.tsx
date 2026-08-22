import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { highlightMatch } from "./highlightMatch";

describe("highlightMatch", () => {
  it("returns the text unchanged when there are no matched indices", () => {
    const { container } = render(<>{highlightMatch("My Project", [])}</>);
    expect(container.querySelector("span")).not.toBeInTheDocument();
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("wraps a contiguous run of matched indices in a single primary-accent-colored span", () => {
    render(<>{highlightMatch("My Project", [3, 4, 5, 6])}</>);
    const match = screen.getByText("Proj");
    expect(match.tagName).toBe("SPAN");
    expect(match).toHaveStyle({ color: "var(--primary)" });
  });

  it("wraps each non-contiguous run of matched indices in its own span", () => {
    const { container } = render(<>{highlightMatch("claude-server", [0, 1, 7, 11, 12])}</>);
    const spans = container.querySelectorAll("span");
    expect(spans).toHaveLength(3);
    expect(spans[0]).toHaveTextContent("cl");
    expect(spans[1]).toHaveTextContent("s");
    expect(spans[2]).toHaveTextContent("er");
  });

  it("preserves the surrounding text around the matches", () => {
    const { container } = render(<>{highlightMatch("My Project", [3, 4, 5, 6])}</>);
    expect(container.textContent).toBe("My Project");
  });

  it("sorts unordered indices before grouping", () => {
    render(<>{highlightMatch("My Project", [6, 3, 5, 4])}</>);
    expect(screen.getByText("Proj")).toBeInTheDocument();
  });
});
