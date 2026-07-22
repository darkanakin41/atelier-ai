import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { highlightMatch } from "./highlightMatch";

describe("highlightMatch", () => {
  it("returns the text unchanged when the query is empty", () => {
    render(<>{highlightMatch("My Project", "")}</>);
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("returns the text unchanged when the query is only whitespace", () => {
    render(<>{highlightMatch("My Project", "   ")}</>);
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("returns the text unchanged when the query does not match", () => {
    const { container } = render(<>{highlightMatch("My Project", "zzz")}</>);
    expect(container.querySelector("span")).not.toBeInTheDocument();
    expect(screen.getByText("My Project")).toBeInTheDocument();
  });

  it("wraps the matched substring in a primary-accent-colored span, case-insensitively", () => {
    render(<>{highlightMatch("My Project", "proj")}</>);
    const match = screen.getByText("Proj");
    expect(match.tagName).toBe("SPAN");
    expect(match).toHaveStyle({ color: "var(--primary)" });
  });

  it("preserves the surrounding text around the match", () => {
    const { container } = render(<>{highlightMatch("My Project", "Proj")}</>);
    expect(container.textContent).toBe("My Project");
  });
});
