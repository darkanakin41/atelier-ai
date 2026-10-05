import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AheadBehindChips } from "./AheadBehindChips";

describe("AheadBehindChips", () => {
  it("renders both counts with descriptive titles", () => {
    render(<AheadBehindChips ahead={2} behind={1} />);
    expect(screen.getByText("↑2")).toHaveAttribute("title", "2 commits ahead of upstream");
    expect(screen.getByText("↓1")).toHaveAttribute("title", "1 commit behind upstream");
  });

  it("omits a zero count", () => {
    render(<AheadBehindChips ahead={0} behind={3} />);
    expect(screen.queryByText(/↑/)).not.toBeInTheDocument();
    expect(screen.getByText("↓3")).toBeInTheDocument();
  });

  it("renders nothing when in sync", () => {
    const { container } = render(<AheadBehindChips ahead={0} behind={0} />);
    expect(container).toBeEmptyDOMElement();
  });
});
