import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { JetBrainsIcon } from "./JetBrainsIcon";

describe("JetBrainsIcon", () => {
  it("is monochrome and inherits the surrounding text colour", () => {
    const { container } = render(<JetBrainsIcon className="size-4 text-muted-foreground" />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveClass("text-muted-foreground");
    expect(svg.querySelector("linearGradient")).toBeNull();
    expect(svg.querySelector("rect")).toHaveAttribute("stroke", "currentColor");
    expect(svg.querySelector("path")).toHaveAttribute("fill", "currentColor");
  });

  it("is hidden from assistive tech when rendered next to a label", () => {
    const { container } = render(<JetBrainsIcon />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});
