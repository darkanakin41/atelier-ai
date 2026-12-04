import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ModifiedBadge } from "./ModifiedBadge";

describe("ModifiedBadge", () => {
  it("renders the modified marker in small mono type", () => {
    render(<ModifiedBadge />);
    const badge = screen.getByText("modified");
    expect(badge.tagName).toBe("SPAN");
    expect(badge).toHaveClass("font-mono", "text-micro");
  });

  it("merges caller classes", () => {
    render(<ModifiedBadge className="ml-1" />);
    expect(screen.getByText("modified")).toHaveClass("ml-1");
  });
});
